import mongoose from "mongoose";
import QueryBuilder from "../../builder/QueryBuilder";
import { sendNotificationToCourse, notifyParentsOfCourseStudents } from "../../utils/sendNotification";
import { CommentModel } from "../Announcement/announcement.model";
import { ZoomServices } from "../Zoom/zoom.services";
import { IClass } from "./class.interface";
import { ClassModel } from "./class.model";
import AppError from "../../errors/AppError";
import  httpStatus  from "http-status";
import { CourseModel } from "../Course/course.model";
import { toClassDay } from "../../utils/taskDateTime";

// const createClassIntoDB = async (payload: Partial<IClass>, userId: string) => {

//   if ((payload as any).isZoomMeeting) {

  
//     const zoomData = await ZoomServices.createZoomMeeting(
//       userId, 
//       payload.title as string, 
//       payload.date as any 
//     );


//     payload.link = zoomData.join_url;
//     payload.zoomMeetingId = zoomData.id;
//      payload.startUrl = zoomData.start_url;
//     payload.zoomStatus = 'scheduled';
//   }


//   payload.createdBy = new mongoose.Types.ObjectId(userId) as any;


//   const result = await ClassModel.create(payload);


//   if (result) {
//     await sendNotificationToCourse(
//       result.course.toString(),
//       'New Class Scheduled! 📚',
//       `Class "${result.title}" is scheduled on ${result.date} at ${result.time}.`,
//       'class'
//     );
//     // Notify parents of all students in the course
//     await notifyParentsOfCourseStudents(
//       result.course.toString(),
//       'New Class Scheduled for [StudentName] 📚',
//       `A new class "${result.title}" has been scheduled for [StudentName].`,
//       'class'
//     );
//   }

//   return result;
// }; 



const createClassIntoDB = async (payload: Partial<IClass>, userId: string) => {
  // Check the course before creating anything (including a Zoom meeting).
  const courseExists = await CourseModel.exists({ _id: payload.course });
  if (!courseExists) {
    throw new AppError(httpStatus.NOT_FOUND, "Course not found!");
  }

  // Store the class day as midnight UTC of the calendar day meant in Egypt, so every
  // reader (reports, Zoom attendance, notifications) gets the same "YYYY-MM-DD" back.
  const classDay = toClassDay(payload.date);
  if (!classDay) {
    throw new AppError(httpStatus.BAD_REQUEST, "Invalid date (use YYYY-MM-DD)");
  }
  payload.date = new Date(`${classDay}T00:00:00.000Z`) as any;

  const isZoomMeeting = (payload as any).isZoomMeeting === true;
  delete (payload as any).isZoomMeeting; // not a stored field

  // Server-controlled fields are never taken from the request.
  delete (payload as any).zoomMeetingId;
  delete (payload as any).startUrl;
  delete (payload as any).recordingLink;
  delete (payload as any).zoomStatus;

  if (isZoomMeeting) {

    const rawDate = payload.date as any; 
    const rawTime = (payload as any).time as string; 

    if (!rawDate || !rawTime) {
      throw new AppError(httpStatus.BAD_REQUEST, "Date and Time are required for Zoom meeting");
    } 

    const datePart = classDay;

    // Robust time parsing
    const timeMatch = rawTime.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!timeMatch) {
      throw new AppError(httpStatus.BAD_REQUEST, "Invalid time format. Example: 10:30 AM");
    }
    
    let hours = parseInt(timeMatch[1], 10);
    const minutes = timeMatch[2];
    const modifier = timeMatch[3]?.toUpperCase();

    if (modifier === 'PM' && hours < 12) {
      hours += 12;
    } else if (modifier === 'AM' && hours === 12) {
      hours = 0;
    }

    const formattedHours = hours.toString().padStart(2, '0');
    const formattedStartTime = `${datePart}T${formattedHours}:${minutes}:00`;

    const zoomData = await ZoomServices.createZoomMeeting(
      userId, 
      payload.title as string, 
      formattedStartTime 
    );

    payload.link = zoomData.join_url;
    payload.zoomMeetingId = zoomData.id;
    payload.startUrl = zoomData.start_url;
    payload.zoomStatus = 'scheduled';
  }

  payload.createdBy = new mongoose.Types.ObjectId(userId) as any;

  const result = await ClassModel.create(payload);

  if (result) {
    const dateLabel = result.date instanceof Date && !Number.isNaN(result.date.getTime())
      ? result.date.toISOString().slice(0, 10)
      : String(result.date);
    await sendNotificationToCourse(
      result.course.toString(),
      'New Class Scheduled! 📚',
      `Class "${result.title}" is scheduled on ${dateLabel} at ${result.time}.`,
      'class'
    );
    await notifyParentsOfCourseStudents(
      result.course.toString(),
      'New Class Scheduled for [StudentName] 📚',
      `A new class "${result.title}" has been scheduled for [StudentName].`,
      'class'
    );
  }

  return result;
};






const getClassesByCourse = async (
  courseId: string, 
  query: Record<string, unknown>,
  role: string
) => {

  const classQuery = new QueryBuilder(
    ClassModel.find({ course: courseId }), 
    query
  )
    .search(['title', 'details']) 
    .filter()
    .sort() 
    .paginate()
    .fields();


  // The Zoom start (host) link is for course staff only. QueryBuilder never lets a client
  // select it, so only an exclusion projection (or none) still needs it removed.
  if (role === 'student' || role === 'parent') {
    const projection = (classQuery.modelQuery.projection() ?? {}) as Record<string, unknown>;
    const isInclusion = Object.values(projection).some((v) => v === 1 || v === true);
    if (!isInclusion) classQuery.modelQuery.select('-startUrl');
  }

  classQuery.modelQuery.populate([
    { path: 'createdBy', select: 'fullName image' },
    {
      path: 'comments',
      match: { parentCommentId: null, isHidden: { $ne: true } },
      select: '-reportedBy',
      populate: [
        { path: 'user', select: 'fullName image role' },
        {
          path: 'replies',
          match: { isHidden: { $ne: true } },
          select: '-reportedBy',
          populate: { path: 'user', select: 'fullName image role' }
        }
      ]
    }
  ]);

  const result = await classQuery.modelQuery;
  const meta = await classQuery.countTotal();

  return { meta, result };
};

export const ClassServices={createClassIntoDB,getClassesByCourse}

















