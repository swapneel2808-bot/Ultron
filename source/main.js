// Entry for the single-file build. The same code runs twice: as the page, and as the brain's background worker.
import * as webllm from './web-llm.js';
if (typeof document === 'undefined') {
  const handler = new webllm.WebWorkerMLCEngineHandler();
  self.onmessage = msg => handler.onmessage(msg);
} else {
  self.__ultronSrc = document.currentScript && document.currentScript.textContent;
  import('./app.js');
}
