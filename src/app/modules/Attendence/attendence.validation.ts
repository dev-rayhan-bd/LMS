import { z } from 'zod';

const objectId = (label: string) =>
  z.string(`${label} is required`).regex(/^[0-9a-fA-F]{24}$/, `Invalid ${label}`);

// One attendance record. Only these fields are stored; anything else is dropped.
const markAttendanceSchema = z.object({
  course: objectId("Course ID"),
  class: objectId("Class ID"),
  student: objectId("Student ID"),
  date: z.string("Date is required").trim().min(1, "Date is required"),
  time: z.string("Time is required").trim().min(1, "Time is required"),
  status: z.enum(['absent', 'late', 'on time'], "Status must be 'absent', 'late' or 'on time'"),
});

// array validation for taking all student attendence
const bulkAttendanceSchema = z.object({
  attendances: z.array(markAttendanceSchema).min(1, "At least one attendance record is required")
});

export const AttendanceValidations = {
  markAttendanceSchema,
  bulkAttendanceSchema
};
