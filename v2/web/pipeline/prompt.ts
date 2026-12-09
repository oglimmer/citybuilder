import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

/** pipeline/prompts/<id>.yaml: one asset (or style image) to generate. Extra keys are for later steps. */
export const PromptFile = z
  .object({
    id: z.string().regex(/^[a-z0-9_/]+$/),
    prompt: z.string().min(10),
    refs: z.array(z.string()).max(10).default([]),
    seed: z.number().int().optional(),
    size: z.string().default('2K'),
  })
  .passthrough();
export type PromptFile = z.infer<typeof PromptFile>;

export function loadPrompt(id: string): PromptFile {
  const p = PromptFile.parse(parse(readFileSync(`pipeline/prompts/${id}.yaml`, 'utf8')));
  if (p.id !== id) throw new Error(`pipeline/prompts/${id}.yaml has id "${p.id}"`);
  return p;
}

/** File extension from the image bytes (Seedream returns JPEG or PNG). */
export function sniffExt(buf: Uint8Array): 'png' | 'jpg' | 'webp' {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[8] === 0x57 && buf[9] === 0x45) return 'webp';
  throw new Error('unknown image format');
}
