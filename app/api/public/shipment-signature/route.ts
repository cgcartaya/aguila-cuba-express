import { createHash } from "node:crypto";
import { z } from "zod";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

const token = z.string().regex(/^[a-f0-9]{64}$/);
const coordinate = z.number().int().min(0).max(1000);
const strokes = z.array(z.array(z.tuple([coordinate, coordinate])).min(2).max(512)).min(1).max(24)
  .refine(lines => lines.reduce((count, line) => count + line.length, 0) <= 3200)
  .refine(lines => lines.some(line => line.some(([x, y]) => Math.hypot(x - line[0][0], y - line[0][1]) >= 8)));
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("view"), token }),
  z.object({ action: z.literal("sign"), token, name: z.string().trim().min(2).max(120), accepted: z.literal(true), strokes }),
]);

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length")) > 48_000) {
    return NextResponse.json({ error: "La firma supera el tamaño permitido." }, { status: 413 });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Revisa el enlace o completa la firma." }, { status: 400 });
  const body = parsed.data;
  const { data, error } = await supabaseAdmin.rpc("use_shipment_sender_signature", {
    p_token_hash: createHash("sha256").update(body.token).digest("hex"),
    ...(body.action === "sign" ? { p_name: body.name, p_strokes: body.strokes } : {}),
  });
  if (error) return NextResponse.json({ error: "No se pudo procesar la firma. Inténtalo de nuevo." }, { status: 500 });
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
