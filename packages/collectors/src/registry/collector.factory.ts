import {
  createGreenhouseCollector,
  type GreenhouseOptions,
} from "../adapters/ats/greenhouse.adapter.js";
import { CollectorRegistry } from "./collector.registry.js";

export function createProductionCollectorRegistry(
  greenhouse: GreenhouseOptions,
): CollectorRegistry {
  return new CollectorRegistry([createGreenhouseCollector(greenhouse)]);
}
