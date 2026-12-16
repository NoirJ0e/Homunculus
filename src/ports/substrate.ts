import type { Post, Speaker } from "../domain/post.js";

/**
 * Substrate port — where posts surface to participants (the Web substrate, ADR-0014; an
 * in-memory capture in tests). The engine emits; the substrate routes/records.
 */
export interface SubstratePort {
  emit(post: Post): Promise<void>;
  /** ADR-0018 — someone joins the table mid-session (a key character called
   *  on stage): their posts carry this name from now on. */
  addSpeaker?(speaker: Speaker): void;
}
