import { Types } from 'mongoose';

export type TCourseStatus = 'Active' | 'Pending' | 'Complete';

export interface ICourse {
  className: string;
  subjectName: string;
  image?: string;
  status: TCourseStatus;
  teacherId?: Types.ObjectId;
  // Legacy single-assistant field, kept for backward compatibility with existing clients.
  // Always mirrors assistantIds[0] (or null). Never write it directly — use course.utils helpers.
  assistantId?: Types.ObjectId | null;
  // Source of truth for all assistants assigned to the course.
  assistantIds: Types.ObjectId[];
  students: Types.ObjectId[];
  totalEnrolled: number; 
}