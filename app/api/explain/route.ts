import { NextRequest, NextResponse } from "next/server";
import { callNim } from "@/lib/nim";
import { buildExplanationUserPrompt, explanationSystemPrompt } from "@/lib/prompts";
import { explanationSchema } from "@/lib/schemas";
import type { PlanExplanation, PlanOption } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { plan } = body as { plan?: PlanOption };

    if (!plan) {
      return NextResponse.json(
        { error: "Missing plan in request body" },
        { status: 400 }
      );
    }

    const response: PlanExplanation = await callNim(
      "explanation",
      explanationSchema,
      explanationSystemPrompt,
      buildExplanationUserPrompt(plan),
      2048
    );

    return NextResponse.json(response);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown explanation error" },
      { status: 500 }
    );
  }
}
