import QueryBuilder from "../../builder/QueryBuilder";
import { sendNotificationToCourse, notifyParentsOfCourseStudents } from "../../utils/sendNotification";
import { CommentModel } from "../Announcement/announcement.model";
import { SubmissionModel } from "../Submission/submission.model";
import { ITask } from "./task.interface";
import { TaskModel } from "./task.model";
import { SAFE_USER_SELECT, UserModel } from "../User/user.model";
import { parseTaskDateTime } from '../../utils/taskDateTime';
import { CourseModel } from "../Course/course.model";
import AppError from "../../errors/AppError";
import httpStatus from "http-status";

const createTaskIntoDB = async (payload: ITask) => {
  const courseExists = await CourseModel.exists({ _id: payload.course });
  if (!courseExists) {
    throw new AppError(httpStatus.NOT_FOUND, 'Course not found!');
  }
  // A task posted after its deadline (e.g. to record an offline exam) is not "new work":
  // no "new task" push and no "deadline passed" alert for it.
  const end = parseTaskDateTime(payload.endDate, payload.endTime);
  const alreadyEnded = end !== null && end.getTime() < Date.now();

  const result = await TaskModel.create({ ...payload, deadlineNotified: alreadyEnded });
  if (alreadyEnded) return result;

  await sendNotificationToCourse(
    payload.course.toString(),
    `New ${payload.type.toUpperCase()}! \ud83d\udcdd`,
    `A new ${payload.type} "${payload.title}" has been posted.`,
    'task'
  );
  // Notify parents of all students in the course
  await notifyParentsOfCourseStudents(
    payload.course.toString(),
    `New ${payload.type.toUpperCase()} for [StudentName] \ud83d\udcdd`,
    `A new ${payload.type} "${payload.title}" has been posted for [StudentName].`,
    'task'
  );
  return result;
};

const getAllTasksFromDB = async (query: Record<string, unknown>) => {
  const taskQuery = new QueryBuilder(
    TaskModel.find().populate([{ path: 'course' }, { path: 'createdBy', select: SAFE_USER_SELECT }]),
    query
  )
    .search(['title', 'type'])
    .filter()
    .sort()
    .paginate()
    .fields()
    .includeAlso(['endDate', 'endTime']); // the status virtual needs them

  const result = await taskQuery.modelQuery;
  const meta = await taskQuery.countTotal();
  return { meta, result };
};


// const getTasksByCourseFromDB = async (
//   courseId: string, 
//   query: Record<string, unknown>,
//   userId: string,
//   role: string
// ) => {
//   // 1. Initialize QueryBuilder to fetch tasks
//   const taskQuery = new QueryBuilder(
//     TaskModel.find({ course: courseId }).populate({
//       path: 'createdBy',
//       select: 'fullName image'
//     }),
//     query
//   )
//     .search(['title'])
//     .filter()
//     .sort()
//     .paginate()
//     .fields();

//   const tasks = await taskQuery.modelQuery;
//   const meta = await taskQuery.countTotal();

//   // 2. Logic for Student or Parent to see userStatus
//   if (role === 'student' || role === 'parent') {
    
//     let targetStudentId = userId;

//     // If it's a parent, they must provide the studentId (child's ID) in query
//     if (role === 'parent') {
//       if (!query.studentId) {
//         return { meta, result: tasks }; // Return tasks without status if no studentId provided
//       }
//       targetStudentId = query.studentId as string;
//     }

//     // Fetch all submissions of the target student for this course
//     const studentSubmissions = await SubmissionModel.find({ 
//       student: targetStudentId, 
//       course: courseId 
//     }).select('task');

//     const submittedTaskIds = studentSubmissions.map(s => s.task.toString());

//     // Map through tasks and inject the userStatus field
//     const resultWithStatus = tasks.map((task: any) => {
//       const taskObj = task.toObject();
//       const now = new Date();
      
//       // Handle potential space or formatting issues in AM/PM time
//       const endDateTime = (parseTaskDateTime(task.endDate, task.endTime) ?? new Date(NaN));

//       let userStatus = "Due Soon"; // Default status

//       if (submittedTaskIds.includes(task._id.toString())) {
//         userStatus = "Done";
//       } else if (now > endDateTime) {
//         userStatus = "Missing";
//       }

//       return {
//         ...taskObj,
//         userStatus // Injected status for UI
//       };
//     });

//     return { meta, result: resultWithStatus };
//   }

//   // 3. For Teachers/Assistants, return normal results without userStatus
//   return { meta, result: tasks };
// };


const getTasksByCourseFromDB = async (
  courseId: string, 
  query: Record<string, unknown>,
  userId: string,
  role: string
) => {

  const taskQuery = new QueryBuilder(
    TaskModel.find({ course: courseId }).populate({
      path: 'createdBy',
      select: 'fullName image'
    }),
    query
  )
    .search(['title'])
    .filter()
    .sort()
    .paginate()
    .fields()
    .includeAlso(['endDate', 'endTime']);

  const tasks = await taskQuery.modelQuery;
  const meta = await taskQuery.countTotal();

  // One query for the comments of every task on the page (not one query per task).
  const allComments = await CommentModel.find({
    taskId: { $in: tasks.map((t: any) => t._id) },
    parentCommentId: null,
    isHidden: { $ne: true },
  })
    .select('-reportedBy')
    .populate('user', 'fullName image role')
    .populate({
      path: 'replies',
      match: { isHidden: { $ne: true } },
      select: '-reportedBy',
      populate: { path: 'user', select: 'fullName image role' }
    });
  const commentsByTask = new Map<string, any[]>();
  for (const comment of allComments) {
    const key = String(comment.taskId);
    if (!commentsByTask.has(key)) commentsByTask.set(key, []);
    commentsByTask.get(key)!.push(comment);
  }

  const tasksWithComments = tasks.map((task: any) => {
    const taskObj = role === 'student' ? hideUntilStarted(task.toObject()) : task.toObject();
    return { ...taskObj, comments: commentsByTask.get(task._id.toString()) ?? [] };
  });


  if (role === 'student' || role === 'parent') {
    let targetStudentId = userId;

    if (role === 'parent') {
      if (!query.studentId) {
        
        return { meta, result: tasksWithComments };
      }
      targetStudentId = query.studentId as string;
      // A parent may only see their own child's progress.
      const isMyChild = await UserModel.exists({ _id: targetStudentId, role: 'student', parentIds: userId });
      if (!isMyChild) {
        throw new AppError(httpStatus.FORBIDDEN, "You can only view your own child's tasks");
      }
    }


    const studentSubmissions = await SubmissionModel.find({ 
      student: targetStudentId, 
      course: courseId 
    }).select('task');

    const submittedTaskIds = studentSubmissions.map(s => s.task.toString());

    const resultWithStatus = tasksWithComments.map((task: any) => {
      const now = new Date();
      const endDateTime = (parseTaskDateTime(task.endDate, task.endTime) ?? new Date(NaN));

      let userStatus = "Due Soon"; // Default

      if (submittedTaskIds.includes(task._id.toString())) {
        userStatus = "Done";
      } else if (now > endDateTime) {
        userStatus = "Missing";
      }

      return {
        ...task,
        userStatus
      };
    });

    return { meta, result: resultWithStatus };
  }

  
  return { meta, result: tasksWithComments };
};


// Fetch single task details with conditional submission info


/**
 * Before a task's start time, students see the task card but not its attached files
 * (e.g. an exam paper posted in advance).
 */
const hideUntilStarted = <T extends Record<string, any>>(taskObj: T): T => {
  const start = parseTaskDateTime(taskObj.startDate, taskObj.startTime);
  if (start && new Date() < start && Array.isArray(taskObj.documents)) {
    (taskObj as any).documents = [];
  }
  return taskObj;
};

const getSingleTaskWithUserStatus = async (taskId: string, userId: string, role: string) => {
  // 1. Fetch the task with teacher details
  const task = await TaskModel.findById(taskId).populate({
    path: 'createdBy',
    select: 'fullName image'
  });

  if (!task) return null;
  const taskObj = task.toObject(); // toObject keeps the `status` virtual that lean() dropped

  // 2. If the user is NOT a student, return the task without submissionInfo
  if (role !== 'student') {
    return taskObj;
  }

  hideUntilStarted(taskObj);

  // 3. Logic for students only: determine submission status
  let submissionStatus = "pending"; 
  let isSubmitted = false;

  const submission = await SubmissionModel.findOne({ task: taskId, student: userId });
  
  if (submission) {
    isSubmitted = true;
    submissionStatus = "submitted";
  } else {
    const now = new Date();
    const endDateTime = (parseTaskDateTime(task.endDate, task.endTime) ?? new Date(NaN));
    
    // If deadline passed and not submitted, mark as "missing"
    if (now > endDateTime) {
      submissionStatus = "missing";
    }
  }

  // 4. Return task with submissionInfo only for students
  return {
    ...taskObj,
    submissionInfo: {
      isSubmitted,
      status: submissionStatus
    }
  };
};









// Opens or closes a task for submissions. Existing submissions and marks are untouched.
const setSubmissionsClosedInDB = async (taskId: string, submissionsClosed: boolean) => {
  const result = await TaskModel.findByIdAndUpdate(taskId, { $set: { submissionsClosed } }, { new: true });
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Task not found');
  return result;
};

export const TaskServices = {
  setSubmissionsClosedInDB,
  createTaskIntoDB,
  getAllTasksFromDB,
  getTasksByCourseFromDB,getSingleTaskWithUserStatus
};