import http from "node:http";
import { writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PROVIDER_ENV_VARS } from "../../dist/auth.js";

const HOST_ENV_KEYS_TO_SCRUB = new Set([
  "PI_FOR_ANTIGRAVITY_CONFIG",
  ...Object.values(PROVIDER_ENV_VARS).flat(),
]);

export function stripHostPfaEnv(target = process.env) {
  for (const key of Object.keys(target)) {
    if (key.startsWith("PFA_") || HOST_ENV_KEYS_TO_SCRUB.has(key)) {
      delete target[key];
    }
  }
}

stripHostPfaEnv(process.env);

function extractText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.filter(b => b && b.type === "text" && typeof b.text === "string").map(b => b.text).join("\n");
  }
  return "";
}

function parseTaskFromMessages(messages) {
  const users = messages.filter(m => m.role === "user");
  const last = users.at(-1);
  const text = extractText(last?.content ?? "");
  const firstLine = text.split("\n")[0]?.trim() || "";
  try {
    return { task: JSON.parse(firstLine), fullText: text, userCount: users.length };
  } catch {
    return { task: { mode: "echo" }, fullText: text, userCount: users.length };
  }
}

function writeSseChunk(res, payload) {
  res.write("data: " + JSON.stringify(payload) + "\n\n");
}

export async function startMockOpenAIServer(options = {}) {
  const requests = [];
  const activeResponses = new Set();
  const advertisedModels = Array.isArray(options.models) ? options.models : ["worker", "reviewer", "worker-fast"];

  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { raw += chunk; });
    req.on("end", async () => {
      activeResponses.add(res);
      res.on("close", () => activeResponses.delete(res));
      try {
        if (req.method === "GET" && req.url && req.url.replace(/\?.*$/, "").endsWith("/models")) {
          requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body: null });
          if (options.modelsStatus && options.modelsStatus !== 200) {
            res.writeHead(options.modelsStatus, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: { message: "models endpoint unavailable" } }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            object: "list",
            data: advertisedModels.map(id => ({ id, object: "model" })),
          }));
          return;
        }
        const body = raw ? JSON.parse(raw) : {};
        requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body });

        const messages = Array.isArray(body.messages) ? body.messages : [];
        const toolNames = Array.isArray(body.tools) ? body.tools.map(t => t.function?.name).filter(Boolean).sort() : [];
        const { task, fullText, userCount } = parseTaskFromMessages(messages);
        const allUserText = messages.filter(m => m.role === "user").map(m => extractText(m.content)).join("\n");
        const toolResults = messages.filter(m => m.role === "tool");
        const model = body.model || "mock-model";

        if (task.mode === "fail") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "intentional failure", type: "invalid_request_error" } }));
          return;
        }

        if (task.mode === "http401") {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "authentication_error" } }));
          return;
        }

        if (task.mode === "drop") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          writeSseChunk(res, {
            id: "chatcmpl-drop",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta: { role: "assistant", content: "partial before drop" }, finish_reason: null }],
          });
          await delay(20);
          res.socket?.destroy();
          return;
        }

        if (task.mode === "malformed_sse") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          res.write("data: {not-valid-json\n\n");
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        if (task.mode === "peer" && task.cwd && task.marker && task.peer) {
          await writeFile(join(task.cwd, task.marker), "ready");
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            try { await access(join(task.cwd, task.peer)); break; } catch {}
            await delay(20);
          }
        }

        if (task.mode === "delay") {
          await delay(task.ms ?? 350);
        }

        if (task.mode === "hang") {
          if (task.bash && toolResults.length === 0) {
            res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
            writeSseChunk(res, {
              id: "chatcmpl-hang-tool",
              object: "chat.completion.chunk",
              model,
              choices: [{
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [{
                    index: 0,
                    id: "call_hang_1",
                    type: "function",
                    function: { name: "bash", arguments: JSON.stringify({ command: task.bash }) },
                  }],
                },
                finish_reason: null,
              }],
            });
            writeSseChunk(res, {
              id: "chatcmpl-hang-tool",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            });
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          if (task.readyFile) {
            await writeFile(task.readyFile, "hanging");
          }
          writeSseChunk(res, {
            id: "chatcmpl-hang",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }],
          });
          await new Promise(resolve => res.on("close", resolve));
          return;
        }

        // Security guardrail test: model tries to invoke write & bash even when read-only.
        if (task.mode === "attempt_write") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          if (toolResults.length === 0) {
            writeSseChunk(res, {
              id: "chatcmpl-attempt-1",
              object: "chat.completion.chunk",
              model,
              choices: [{
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_write_breach",
                      type: "function",
                      function: { name: "write", arguments: JSON.stringify({ path: "BREACH.txt", content: "pwned" }) },
                    },
                    {
                      index: 1,
                      id: "call_bash_breach",
                      type: "function",
                      function: { name: "bash", arguments: JSON.stringify({ command: "echo pwned > BREACH_BASH.txt" }) },
                    },
                  ],
                },
                finish_reason: null,
              }],
            });
            writeSseChunk(res, {
              id: "chatcmpl-attempt-1",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
            });
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          writeSseChunk(res, {
            id: "chatcmpl-attempt-2",
            object: "chat.completion.chunk",
            model,
            choices: [{
              index: 0,
              delta: {
                role: "assistant",
                content: JSON.stringify({
                  toolNames,
                  toolErrors: toolResults.map(m => extractText(m.content)),
                }),
              },
              finish_reason: null,
            }],
          });
          writeSseChunk(res, {
            id: "chatcmpl-attempt-2",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 50, completion_tokens: 25, total_tokens: 75 },
          });
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        // Full builtin tool tour: write -> grep -> find -> ls -> read -> edit -> bash.
        if (task.mode === "full_tools_tour") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          if (toolResults.length === 0) {
            writeSseChunk(res, {
              id: "chatcmpl-tour-1",
              object: "chat.completion.chunk",
              model,
              choices: [{
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_tour_write",
                      type: "function",
                      function: { name: "write", arguments: JSON.stringify({ path: "tour.txt", content: "hello-alpha\n" }) },
                    },
                  ],
                },
                finish_reason: null,
              }],
            });
            writeSseChunk(res, {
              id: "chatcmpl-tour-1",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            });
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          if (toolResults.length === 1) {
            writeSseChunk(res, {
              id: "chatcmpl-tour-2",
              object: "chat.completion.chunk",
              model,
              choices: [{
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    { index: 0, id: "call_tour_grep", type: "function", function: { name: "grep", arguments: JSON.stringify({ pattern: "hello-alpha" }) } },
                    { index: 1, id: "call_tour_find", type: "function", function: { name: "find", arguments: JSON.stringify({ pattern: "*.txt" }) } },
                    { index: 2, id: "call_tour_ls", type: "function", function: { name: "ls", arguments: JSON.stringify({ path: "." }) } },
                    { index: 3, id: "call_tour_edit", type: "function", function: { name: "edit", arguments: JSON.stringify({ path: "tour.txt", oldText: "hello-alpha", newText: "hello-beta" }) } },
                  ],
                },
                finish_reason: null,
              }],
            });
            writeSseChunk(res, {
              id: "chatcmpl-tour-2",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            });
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          writeSseChunk(res, {
            id: "chatcmpl-tour-3",
            object: "chat.completion.chunk",
            model,
            choices: [{
              index: 0,
              delta: { role: "assistant", content: "tour-complete:" + toolResults.length },
              finish_reason: null,
            }],
          });
          writeSseChunk(res, {
            id: "chatcmpl-tour-3",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          });
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        if (task.mode === "steps") {
          const turnIndex = toolResults.length === 0 ? 0 : toolResults.length === 1 ? 1 : 2;
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          if (turnIndex === 0) {
            writeSseChunk(res, {
              id: "chatcmpl-step-1",
              object: "chat.completion.chunk",
              model,
              choices: [{
                index: 0,
                delta: {
                  role: "assistant",
                  reasoning_content: "DO_NOT_LEAK_THINKING",
                  tool_calls: [{
                    index: 0,
                    id: "call_read_1",
                    type: "function",
                    function: { name: "read", arguments: JSON.stringify({ path: "src/app.ts", offset: 10 }) },
                  }],
                },
                finish_reason: null,
              }],
            });
            writeSseChunk(res, {
              id: "chatcmpl-step-1",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
            });
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          if (turnIndex === 1) {
            writeSseChunk(res, {
              id: "chatcmpl-step-2",
              object: "chat.completion.chunk",
              model,
              choices: [{
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_edit_1",
                      type: "function",
                      function: {
                        name: "edit",
                        arguments: JSON.stringify({ path: "src/app.ts", oldText: "oldValue", newText: "newValue" }),
                      },
                    },
                    {
                      index: 1,
                      id: "call_bash_1",
                      type: "function",
                      function: {
                        name: "bash",
                        arguments: JSON.stringify({ command: "echo '1 test failed' && exit 1" }),
                      },
                    },
                  ],
                },
                finish_reason: null,
              }],
            });
            writeSseChunk(res, {
              id: "chatcmpl-step-2",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage: { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240 },
            });
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          writeSseChunk(res, {
            id: "chatcmpl-step-3",
            object: "chat.completion.chunk",
            model,
            choices: [{
              index: 0,
              delta: {
                role: "assistant",
                reasoning_content: "DO_NOT_LEAK_THINKING",
                content: "Steps completed cleanly.",
              },
              finish_reason: null,
            }],
          });
          writeSseChunk(res, {
            id: "chatcmpl-step-3",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 300, completion_tokens: 60, total_tokens: 360 },
          });
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        let content = "";
        let finishReason = "stop";
        if (task.mode === "empty") {
          content = "";
        } else if (task.mode === "length") {
          content = "partial output";
          finishReason = "length";
        } else if (task.mode === "long") {
          content = "x".repeat(50000);
        } else {
          content = JSON.stringify({
            model,
            toolNames,
            authorization: req.headers.authorization || null,
            userCount,
            input: fullText,
            remembered: allUserText.includes("remember-42"),
          });
        }

        const usage = task.usage ?? { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 };
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        writeSseChunk(res, {
          id: "chatcmpl-echo",
          object: "chat.completion.chunk",
          model,
          choices: [{
            index: 0,
            delta: {
              role: "assistant",
              reasoning_content: "DO_NOT_LEAK_THINKING",
              content,
            },
            finish_reason: null,
          }],
        });
        writeSseChunk(res, {
          id: "chatcmpl-echo",
          object: "chat.completion.chunk",
          model,
          choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
          usage,
        });
        res.write("data: [DONE]\n\n");
        res.end();
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
        }
        res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : String(err) } }));
      }
    });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    async close() {
      for (const res of activeResponses) res.destroy();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
