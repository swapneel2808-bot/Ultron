// Runs Ultron's brain in the background so the screen stays smooth.
import * as webllm from './web-llm.js';
const handler = new webllm.WebWorkerMLCEngineHandler();
self.onmessage = msg => handler.onmessage(msg);
