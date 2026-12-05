import http from "node:http";
import { writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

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

export async function startMockOpenAIServer() {
  const requests = [];
  const activeResponses = new Set();

  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { raw += chunk; });
    req.on("end", async () => {
      activeResponses.add(res);
      res.on("close", () => activeResponses.delete(res));
      try {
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
          // Otherwise hold SSE open until client aborts.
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
