import { NextRequest, NextResponse } from "next/server";
import { callNim } from "@/lib/nim";
import { buildExtractionUserPrompt, extractionSystemPrompt } from "@/lib/prompts";
import { extractionSchema } from "@/lib/schemas";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { rawText, currentDate, timezone } = body as {
      rawText?: string;
      currentDate?: string;
      timezone?: string;
    };

    if (!rawText?.trim()) {
      return NextResponse.json({ commitments: [] });
    }

    const { commitments } = await callNim(
      "commitments",
      extractionSchema,
      extractionSystemPrompt,
      buildExtractionUserPrompt(
        rawText,
        currentDate ?? new Date().toISOString().split("T")[0],
        timezone ?? "UTC"
      ),
      4096
    );
    return NextResponse.json({ commitments });
  } catch (error) {
    return NextResponse.json(
      { commitments: [], error: error instanceof Error ? error.message : "Unknown extract error" },
      { status: 500 }
    );
  }
}
