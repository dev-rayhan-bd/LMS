import { z } from 'zod';

const objectId = (message: string) =>
  z.string({ message }).regex(/^[0-9a-fA-F]{24}$/, `Invalid ${message.replace(/ is required$/, '')}`);

// Form fields arrive as strings ("8"), JSON bodies as numbers (8): both are accepted.
const numberField = (message: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
    z.number({ message }),
  );

const marksShape = {
  marks: numberField("Marks are required").pipe(z.number().min(0, "Marks cannot be negative")),
  totalMarks: numberField("Total marks are required").pipe(z.number().min(1, "Total marks must be at least 1")),
  feedback: z.string().optional(),
};

const marksNotAboveTotal = (data: { marks: number; totalMarks: number }, ctx: z.RefinementCtx) => {
  if (data.marks > data.totalMarks) {
    ctx.addIssue({ code: 'custom', path: ['marks'], message: 'Marks cannot be greater than total marks' });
  }
};

const createSubmissionSchema = z.object({
  task: objectId("Task ID is required"),
  // Kept for existing clients; the server always uses the task's own course.
  course: z.string({ message: "Course ID is required" }),
});

// A resubmission only replaces the answer file; the task and course never change.
const updateSubmissionSchema = z.object({});

const markSubmissionSchema = z.object(marksShape).superRefine(marksNotAboveTotal);

const offlineMarkSubmissionSchema = z
  .object({
    task: objectId("Task ID is required"),
    student: objectId("Student ID is required"),
    // Kept for existing clients; the server always uses the task's own course.
    course: z.string({ message: "Course ID is required" }),
    ...marksShape,
  })
  .superRefine(marksNotAboveTotal);

export const SubmissionValidations = {
  createSubmissionSchema,
  markSubmissionSchema,
  updateSubmissionSchema,
  offlineMarkSubmissionSchema
};
