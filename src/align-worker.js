import { parentPort, workerData } from "node:worker_threads";
import { alignCues } from "./align.js";
parentPort.postMessage(alignCues(workerData.reference, workerData.hebrew));
