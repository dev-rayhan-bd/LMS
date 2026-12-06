import { z } from 'zod';
import { parseTaskDateTime } from '../../utils/taskDateTime';

const createTaskValidationSchema = z
  .object({
    course: z.string("Course ID is required").regex(/^[0-9a-fA-F]{24}$/, "Invalid course ID"),
    title: z.string("Title is required").trim().min(1, "Title is required"),
    type: z.enum(['homework', 'exam']),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format (YYYY-MM-DD)"),
    startTime: z.string().regex(/^(0?[1-9]|1[0-2]):[0-5][0-9]\s?(AM|PM)$/i, "Invalid time format (e.g. 10:00 AM)"),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format (YYYY-MM-DD)"),
    endTime: z.string().regex(/^(0?[1-9]|1[0-2]):[0-5][0-9]\s?(AM|PM)$/i, "Invalid time format (e.g. 10:00 PM)"),
    details: z.string("Details are required").trim().min(1, "Details are required"),
  })
  .superRefine((data, ctx) => {
    const start = parseTaskDateTime(data.startDate, data.startTime);
    const end = parseTaskDateTime(data.endDate, data.endTime);
    if (!start) {
      ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'Invalid start date' });
    }
    if (!end) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Invalid end date' });
    }
    if (start && end && end <= start) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date/time must be after the start date/time' });
    }
  });

const submissionStatusSchema = z.object({
  submissionsClosed: z.boolean({ message: 'submissionsClosed must be true or false' }),
});

export const TaskValidations = {
  createTaskValidationSchema,
  submissionStatusSchema,
};
