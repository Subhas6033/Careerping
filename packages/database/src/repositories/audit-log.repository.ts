import type { ClientSession } from "mongoose";
import { AuditLog, type AuditEvent } from "../models/audit-log.model.js";

export async function appendPublicationEvent(event: AuditEvent, session: ClientSession) {
  if (!session.inTransaction()) throw new Error("Publication audit requires a transaction");
  await new AuditLog(event).save({ session });
}
