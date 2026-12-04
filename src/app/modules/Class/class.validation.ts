import { z } from 'zod';
// export const ClassValidation = z.object({
//   course: z.string(),
//   title: z.string(),
//   date: z.string().transform(v => new Date(v)),
//   time: z.string(),
//   details: z.string(),
//   link: z.string().url(),
// });
export const ClassValidation = z
  .object({
    course: z.string("Course ID is required").regex(/^[0-9a-fA-F]{24}$/, "Invalid course ID"),
    title: z.string("Title is required").trim().min(1, "Title is required"),
    date: z
      .string("Date is required")
      .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date (use YYYY-MM-DD)"),
    time: z
      .string("Time is required")
      .regex(/^(\d{1,2}):([0-5]\d)\s*(AM|PM)?$/i, "Invalid time format. Example: 10:30 AM"),
    details: z.string("Details are required").trim().min(1, "Details are required"),
    link: z.string().trim().optional(),
    // Multipart form fields arrive as strings, so "true" / "false" are accepted too.
    isZoomMeeting: z
      .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
      .optional()
      .default(false),
  })
  .superRefine((data, ctx) => {
    if (!data.isZoomMeeting && !data.link) {
      ctx.addIssue({ code: 'custom', path: ['link'], message: 'Class link is required (or set isZoomMeeting to true)' });
    }
  });