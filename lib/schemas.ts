import { z } from "zod";

// What each prompt must return. nim.ts sends these to the model as JSON schemas
// and checks the reply against them, so routes never see malformed data.

const fraction = z.number().min(0).max(1);

export const extractionSchema = z.object({
  commitments: z.array(
    z.object({
      title: z.string().min(1),
      source: z.string(),
      hard_or_soft: z.enum(["hard", "soft"]),
      earliest_start: z.string().nullable(),
      latest_end: z.string().nullable(),
      date_confidence: fraction,
      location: z.string().nullable(),
      reason: z.string(),
      confidence: fraction,
      notes: z.string(),
    })
  ),
});

export const planSchema = z.object({
  options: z
    .array(
      z.object({
        title: z.string().min(1),
        score_breakdown: z.object({
          goal_alignment: fraction,
          deadline_safety: fraction,
          commute_burden: fraction,
          downtime_protection: fraction,
          flexibility: fraction,
        }),
        summary: z.string(),
        warnings: z.array(z.string()),
        blocks: z
          .array(
            z.object({
              title: z.string().min(1),
              type: z.enum(["existing", "proposed", "buffer", "deep_work", "downtime", "commute"]),
              start: z.string(),
              end: z.string(),
              location: z.string().nullable(),
              actionable: z.boolean(),
            })
          )
          .min(1),
      })
    )
    .min(2)
    .max(3),
});

export const explanationSchema = z.object({
  explanation: z.string().min(1),
  tradeoffs: z.array(z.string()),
  risks: z.array(z.string()),
});

export type RawPlanOption = z.infer<typeof planSchema>["options"][number];
