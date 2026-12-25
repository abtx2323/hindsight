// worker.js: a searcher in a web worker.

import { Searcher } from './searcher.js';

const searcher = new Searcher((message) => self.postMessage(message));
self.onmessage = (event) => searcher.receive(event.data);
self.postMessage({ type: 'hello' });
