import { parentPort, workerData } from "node:worker_threads";
import { alignCues } from "./align.js";
import { alignPiecewise } from "./piecewise.js";
parentPort.postMessage(workerData.mode === "piecewise" ? alignPiecewise(workerData.reference, workerData.hebrew) : alignCues(workerData.reference, workerData.hebrew));
