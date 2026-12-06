import httpStatus from "http-status";
import AppError from "../../errors/AppError";
import { TaskModel } from "../Task/task.model";
import { ISubmission } from "./submission.interface";
import { SubmissionModel } from "./submission.model";
import { notifyParentOfStudent, sendPushNotification } from "../../utils/sendNotification";
import QueryBuilder from "../../builder/QueryBuilder";
import { SAFE_USER_SELECT } from "../User/user.model";
import { parseTaskDateTime } from '../../utils/taskDateTime';
import { CourseModel } from "../Course/course.model";
import { DEFAULT_LIMIT, MAX_LIMIT } from "../../builder/QueryBuilder";
import { deleteUploadedFile } from "../../middleware/upload";

// Same page / limit rules as QueryBuilder, for the early "nothing matches" answers.
const emptyMeta = (query: Record<string, unknown>) => {
  const page = Math.floor(Number(query?.page));
  const limit = Math.floor(Number(query?.limit));
  return {
    page: Number.isFinite(page) && page >= 1 ? page : 1,
    limit: Number.isFinite(limit) && limit >= 1 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT,
    total: 0,
    totalPage: 0,
  };
};

const SUBMISSIONS_CLOSED_MESSAGE = "Submissions for this task have been closed by your teacher.";

const submitTaskIntoDB = async (payload: Partial<ISubmission>) => {
  const task = await TaskModel.findById(payload.task);
  if (!task) throw new AppError(httpStatus.NOT_FOUND, "Task not found");
  if (task.submissionsClosed) {
    throw new AppError(httpStatus.FORBIDDEN, SUBMISSIONS_CLOSED_MESSAGE);
  }

  // The submission always belongs to the task's course, whatever course the client sent.
  payload.course = task.course;
  const enrolled = await CourseModel.exists({ _id: task.course, students: payload.student });
  if (!enrolled) {
    throw new AppError(httpStatus.FORBIDDEN, "You are not enrolled in this course!");
  }

  const isAlreadySubmitted = await SubmissionModel.findOne({
    task: payload.task,
    student: payload.student
  });

  const now = new Date();
  // A task cannot be answered before it opens.
  const startDateTime = parseTaskDateTime((task as any).startDate, (task as any).startTime);
  if (startDateTime && now < startDateTime) {
    throw new AppError(httpStatus.BAD_REQUEST, "This task has not started yet");
  }
  const endDateTime = (parseTaskDateTime(task.endDate, task.endTime) ?? new Date(NaN));
  payload.submissionStatus = now > endDateTime ? 'late' : 'in time';

  if (isAlreadySubmitted) {
    if (isAlreadySubmitted.isMarked) {
      throw new AppError(
          httpStatus.BAD_REQUEST, 
          "Cannot update a marked submission."
      );
    }

    // Same rule as resubmitting: without a new file nothing changes.
    if (!payload.answerPdf) {
      return isAlreadySubmitted;
    }
    // isMarked is checked again in the same write: a teacher may have marked it meanwhile.
    const result = await SubmissionModel.findOneAndUpdate(
      { _id: isAlreadySubmitted._id, isMarked: { $ne: true } },
      { answerPdf: payload.answerPdf, submissionStatus: payload.submissionStatus },
      { new: true, runValidators: true }
    );
    if (!result) {
      throw new AppError(httpStatus.BAD_REQUEST, "Cannot update a marked submission.");
    }
    // The replaced answer file is no longer referenced.
    if (isAlreadySubmitted.answerPdf && isAlreadySubmitted.answerPdf !== payload.answerPdf) {
      await deleteUploadedFile(isAlreadySubmitted.answerPdf);
    }
    return result;
  }

  // A first submission needs the answer file; an empty one would count as "completed".
  if (!payload.answerPdf) {
    throw new AppError(httpStatus.BAD_REQUEST, "Please upload your answer file");
  }

  const result = await SubmissionModel.create(payload);
  return result;
};

const resubmitTaskIntoDB = async (id: string, studentId: string, payload: Partial<ISubmission>) => {
  const submission = await SubmissionModel.findById(id);
  if (!submission) throw new AppError(httpStatus.NOT_FOUND, "Submission not found");

  if (submission.student.toString() !== studentId) {
    throw new AppError(httpStatus.FORBIDDEN, "You are not authorized to update this submission");
  }

  if (submission.isMarked) {
    throw new AppError(httpStatus.BAD_REQUEST, "Cannot resubmit a marked submission");
  }

  // Only the answer file can change; without a new file there is nothing to resubmit,
  // so the submission (and its in-time / late status) is left as it is.
  if (!payload.answerPdf) {
    return submission;
  }

  const update: Partial<ISubmission> = { answerPdf: payload.answerPdf };
  const task = await TaskModel.findById(submission.task);
  if (task?.submissionsClosed) {
    throw new AppError(httpStatus.FORBIDDEN, SUBMISSIONS_CLOSED_MESSAGE);
  }
  if (task) {
    const now = new Date();
    const endDateTime = (parseTaskDateTime(task.endDate, task.endTime) ?? new Date(NaN));
    update.submissionStatus = now > endDateTime ? 'late' : 'in time';
  }

  const result = await SubmissionModel.findOneAndUpdate(
    { _id: id, isMarked: { $ne: true } },
    update,
    { new: true, runValidators: true }
  );
  if (!result) {
    throw new AppError(httpStatus.BAD_REQUEST, "Cannot resubmit a marked submission");
  }
  if (submission.answerPdf && submission.answerPdf !== payload.answerPdf) {
    await deleteUploadedFile(submission.answerPdf);
  }
  return result;
};


// Fetch a single submission by its ID
const getSingleSubmissionFromDB = async (submissionId: string) => {
  return await SubmissionModel.findById(submissionId).populate([
    { path: 'student', select: 'fullName image email contact' },
    { path: 'task', select: 'title type details documents endDate endTime' },
    { path: 'course', select: 'className subjectName' }
  ]);
};


const getMySubmissionsFromDB = async (
  studentId: string,
  courseId: string,
  query: Record<string, unknown>
) => {
  const { type, status, ...restQuery } = query;


  const taskQueryObj: any = { course: courseId };
  if (type !== undefined && typeof type !== 'string') {
    throw new AppError(httpStatus.BAD_REQUEST, "Invalid type filter");
  }
  if (status !== undefined && typeof status !== 'string') {
    throw new AppError(httpStatus.BAD_REQUEST, "Invalid status filter");
  }
  if (type) taskQueryObj.type = type;

  let taskIds: any[] = [];
  

  if (type || status) {
    let tasks = await TaskModel.find(taskQueryObj);

    if (status) {
      tasks = tasks.filter((t: any) => t.status === status);
    }

    taskIds = tasks.map(t => t._id);


    if (taskIds.length === 0) {
      return { meta: emptyMeta(restQuery), result: [] };
    }
  }


  const filterCriteria: any = { 
    student: studentId, 
    course: courseId 
  };


  if (type || status) {
    filterCriteria.task = { $in: taskIds };
  }

  const submissionQuery = new QueryBuilder(
    SubmissionModel.find(filterCriteria),
    restQuery
  )
    .filter()
    .sort()
    .paginate()
    .fields();

  submissionQuery.modelQuery.populate([
    { 
      path: 'task', 
      select: 'title type startDate startTime endDate endTime' // status is computed from endDate + endTime
    },
    { 
      path: 'course', 
      select: 'className subjectName' 
    }
  ]);

  const result = await submissionQuery.modelQuery;
  const meta = await submissionQuery.countTotal();

  return { meta, result };
};




const markSubmissionInDB = async (id: string, payload: Partial<ISubmission>) => {
  const submission = await SubmissionModel.findById(id);
  if (!submission) throw new AppError(httpStatus.NOT_FOUND, "Submission not found");

  // Auto-calculate percentage
  const marks = payload.marks ?? 0;
  const totalMarks = payload.totalMarks ?? 1;
  const percentage = parseFloat(((marks / totalMarks) * 100).toFixed(2));

  // Only the marking fields can be set here.
  const update: Partial<ISubmission> = { marks, totalMarks, percentage, isMarked: true };
  if (payload.feedback !== undefined) update.feedback = payload.feedback;
  if (payload.correctAnswerPdf) update.correctAnswerPdf = payload.correctAnswerPdf;

  const result = await SubmissionModel.findByIdAndUpdate(
    id,
    update,
    { new: true, runValidators: true }
  );
   if (result) {
    // Notify the specific student
    await sendPushNotification(
      result.student.toString(),
      'Result Published! 🎉',
      `Your marks for the task have been published. Check it now!`,
      'result'
    );
        // 2. Notify Parent
    await notifyParentOfStudent(
      result.student.toString(),
      'Academic Progress Update 📈',
      `[StudentName]'s latest homework/exam results are now available.`,
      'result'
    );
  
  }
  return result;
};

const markOfflineSubmissionInDB = async (payload: Partial<ISubmission>) => {
  const task = await TaskModel.findById(payload.task);
  if (!task) throw new AppError(httpStatus.NOT_FOUND, "Task not found");

  // The student must be enrolled in the task's course; the record uses that course.
  const enrolled = await CourseModel.exists({ _id: task.course, students: payload.student });
  if (!enrolled) {
    throw new AppError(httpStatus.BAD_REQUEST, "This student is not enrolled in the task's course.");
  }

  const isAlreadySubmitted = await SubmissionModel.findOne({
    task: payload.task,
    student: payload.student
  });

  if (isAlreadySubmitted) {
    throw new AppError(
        httpStatus.BAD_REQUEST,
        "This student has already submitted this task."
    );
  }

  // Auto-calculate percentage
  const marks = payload.marks ?? 0;
  const totalMarks = payload.totalMarks ?? 1;
  const percentage = parseFloat(((marks / totalMarks) * 100).toFixed(2));

  const submissionPayload: Partial<ISubmission> = {
    task: task._id,
    student: payload.student,
    course: task.course,
    marks,
    totalMarks,
    feedback: payload.feedback,
    correctAnswerPdf: payload.correctAnswerPdf,
    submissionStatus: 'offline',
    isMarked: true,
    percentage,
  };

  const result = await SubmissionModel.create(submissionPayload);
  await result.populate({ path: 'student', select: SAFE_USER_SELECT });

  if (result) {
    await sendPushNotification(
      payload.student!.toString(),
      'Result Published! 🎉',
      `Your marks for the task have been published. Check it now!`,
      'result'
    );
    await notifyParentOfStudent(
      payload.student!.toString(),
      'Academic Progress Update 📈',
      `[StudentName]'s latest homework/exam results are now available.`,
      'result'
    );
  }
  return result;
};

// Fetch all submissions for a specific task with QueryBuilder support


const getSubmissionsByTaskFromDB = async (taskId: string, query: Record<string, unknown>) => {
  const { type, status, ...restQuery } = query;


  const targetTask = await TaskModel.findById(taskId);

  if (!targetTask) {
    return { meta: emptyMeta(restQuery), result: [] };
  }

  if (type && targetTask.type !== type) {
    return { meta: emptyMeta(restQuery), result: [] };
  }

  if (status && (targetTask as any).status !== status) {
    return { meta: emptyMeta(restQuery), result: [] };
  }

  const submissionQuery = new QueryBuilder(
    SubmissionModel.find({ task: taskId }),
    restQuery
  )
    .filter()
    .sort()
    .paginate()
    .fields();

  
  submissionQuery.modelQuery.populate([
    { 
      path: 'student', 
      select: 'fullName image email contact' 
    },
    { 
      path: 'task', 
      select: 'title type status endDate endTime'
    }
  ]);

  const result = await submissionQuery.modelQuery;
  const meta = await submissionQuery.countTotal();

  return { meta, result };
};


export const SubmissionServices = {
  submitTaskIntoDB,
  resubmitTaskIntoDB,
  markSubmissionInDB,
  markOfflineSubmissionInDB,
  getSubmissionsByTaskFromDB,
  getMySubmissionsFromDB,
  getSingleSubmissionFromDB
};