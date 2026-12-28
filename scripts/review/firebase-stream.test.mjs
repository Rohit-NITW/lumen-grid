import assert from "node:assert/strict";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { watchReviewValue } from "./firebase-stream.mjs";

test("one authenticated subscription handles idle time, updates and a fresh snapshot after disconnect", async () => {
  let connections = 0, response;
  const server = http.createServer((req,res) => {
    if (new URL(req.url,"http://localhost").searchParams.get("auth") !== "test-only-token") {
      res.writeHead(403).end();
      return;
    }
    connections++;
    response=res;
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.write('event: put\ndata: {"path":"/","data":'+connections+'}\n\n');
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const stream=watchReviewValue("http://127.0.0.1:"+server.address().port+"/command.json","test-only-token");
  async function expectValue(wanted) {
    for (let i=0; i<150; i++) {
      if (stream.value === wanted) return;
      await delay(25);
    }
    assert.equal(stream.value,wanted);
  }
  try {
    await expectValue(1);
    response.write('event: keep-alive\ndata: null\n\n');
    response.write('event: put\ndata: {"path":"/","data":"updated"}\n\n');
    await expectValue("updated");
    assert.equal(connections,1);
    response.end();
    await expectValue(undefined);
    await expectValue(2);
    assert.equal(connections,2);
  } finally {
    stream.stop();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
  assert.equal(stream.value,undefined);
});
