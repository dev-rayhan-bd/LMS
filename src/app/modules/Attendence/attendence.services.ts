import mongoose from "mongoose";
import QueryBuilder from "../../builder/QueryBuilder";
import { IAttendance } from "./attendence.interface";
import { AttendanceModel } from "./attendence.model";
import { notifyParentOfStudent } from "../../utils/sendNotification";
import { CourseModel } from "../Course/course.model";
import httpStatus from "http-status";
import AppError from "../../errors/AppError";
import { ClassModel } from "../Class/class.model";
import { parseTaskDateTime } from "../../utils/taskDateTime";



// const markAttendanceInDB = async (attendances: IAttendance[]) => {
//   const results = [];
//   for (const data of attendances) {
//     const res = await AttendanceModel.findOneAndUpdate(
//       { course: data.course, student: data.student, date: data.date },
//       data,
//       { upsert: true, new: true }
//     );
//       // Notify Parent about individual attendance status
//     if (res) {
//         await notifyParentOfStudent(
//             data.student.toString(),
//             'Attendance Alert 🔔',
//             `[StudentName] has been marked "${data.status}" for today's class.`,
//             'general'
//         );
//     }
//     results.push(res);
//   }
//   return results;
// };
const markAttendanceInDB = async (attendances: IAttendance[]) => {
  if (!Array.isArray(attendances) || attendances.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, "At least one attendance record is required");
  }

  // 1. Check every record before writing any, so a bad record cannot leave a half-saved batch.
  const classCache = new Map<string, { title: string; day: Date | null; students: Set<string> }>();
  const seen = new Set<string>();
  for (const data of attendances) {
    // The same student twice for one class in a batch is ambiguous (which status wins?).
    const pair = `${data.class}:${data.student}`;
    if (seen.has(pair)) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        `Student ID ${data.student} appears more than once for Class ID ${data.class}`
      );
    }
    seen.add(pair);

    const key = `${data.class}:${data.course}`;
    let info = classCache.get(key);
    if (!info) {
      const cls = await ClassModel.findOne({ _id: data.class, course: data.course }).select('title date');
      if (!cls) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          `Class ID ${data.class} does not belong to Course ID ${data.course}`
        );
      }
      const course = await CourseModel.findById(data.course).select('students').lean();
      info = {
        title: cls.title,
        day: cls.date instanceof Date && !Number.isNaN(cls.date.getTime()) ? cls.date : null,
        students: new Set((course?.students ?? []).map((s: any) => s.toString())),
      };
      classCache.set(key, info);
    }
    if (!info.students.has(data.student.toString())) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        `Student ID ${data.student} is not enrolled in Course ID ${data.course}`
      );
    }
  }

  // 2. Save. Only whitelisted fields are written.
  const results = [];
  for (const data of attendances) {
    const classInfo = classCache.get(`${data.class}:${data.course}`);
    const record = {
      course: data.course,
      class: data.class,
      student: data.student,
      // The attendance belongs to the class's day, whatever date the client sent.
      date: classInfo?.day ? classInfo.day.toISOString().slice(0, 10) : data.date,
      time: data.time,
      status: data.status,
      markedBy: data.markedBy,
    };

    const previous = await AttendanceModel.findOneAndUpdate(
      { class: data.class, student: data.student },
      record,
      { upsert: true, new: false, runValidators: true, setDefaultsOnInsert: true }
    );
    const res = await AttendanceModel.findOne({ class: data.class, student: data.student });

    // Tell the parents only when the status is new or actually changed.
    if (res && previous?.status !== res.status) {
      const info = classCache.get(`${data.class}:${data.course}`);
      await notifyParentOfStudent(
        data.student.toString(),
        'Attendance Alert 🔔',
        `Your child has been marked "${data.status}" for class: ${info?.title ?? ''}`,
        'general'
      );
    }

    results.push(res);
  }
  return results;
};

// `allowedCourseIds` limits results to those courses (used for teachers and assistants, who may only
// see attendance of courses they are assigned to). Wrapped in $and so a `course` query
// filter can narrow the results but never widen them.
const getAllAttendanceFromDB = async (
  query: Record<string, unknown>,
  allowedCourseIds?: mongoose.Types.ObjectId[]
) => {
  const baseFilter = allowedCourseIds ? { $and: [{ course: { $in: allowedCourseIds } }] } : {};
  const attendanceQuery = new QueryBuilder(
    AttendanceModel.find(baseFilter),
    query
  )
    .filter()
    .sort()
    .paginate()
    .fields();
 attendanceQuery.modelQuery.populate([
    {
      path: 'course',
      select: 'className subjectName'
    },
    {
      path: 'markedBy',
      select: 'fullName image' 
    }
  ]);
  const result = await attendanceQuery.modelQuery;
  const meta = await attendanceQuery.countTotal();
  return { meta, result };
};


const getStudentAttendanceFromDB = async (studentId: string, query: Record<string, unknown>) => {
  const attendanceQuery = new QueryBuilder(
    AttendanceModel.find({ student: studentId }),
    query
  )
    .filter()
    .sort()
    .paginate()
    .fields();

  attendanceQuery.modelQuery.populate([
    {
      path: 'course',
      select: 'className subjectName'
    },
    {
      path: 'markedBy',
      select: 'fullName image' 
    }
  ]);

  const result = await attendanceQuery.modelQuery;
  const meta = await attendanceQuery.countTotal();
  return { meta, result };
};




const getAttendanceStatsFromDB = async (courseId: string, studentId?: string) => {
  if (!mongoose.isObjectIdOrHexString(courseId)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid course ID');
  }
  if (studentId && !mongoose.isObjectIdOrHexString(studentId)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid student ID');
  }
  // Only classes that have already started count (same rule as the progress reports).
  const now = new Date();
  const classes = await ClassModel.find({ course: courseId }).select('_id date time').lean();
  const heldClassIds = classes
    .filter((cls: any) => {
      if (!(cls.date instanceof Date) || Number.isNaN(cls.date.getTime())) return false;
      const start = parseTaskDateTime(cls.date.toISOString().slice(0, 10), cls.time) ?? cls.date;
      return start <= now;
    })
    .map((cls) => cls._id);

  const matchQuery: any = {
    course: new mongoose.Types.ObjectId(courseId),
    class: { $in: heldClassIds },
  };

  let studentCount = 1;
  if (studentId) {
    matchQuery.student = new mongoose.Types.ObjectId(studentId);
  } else {
    // Course-wide numbers only count students who are still enrolled.
    const course = await CourseModel.findById(courseId).select('students').lean();
    matchQuery.student = { $in: course?.students ?? [] };
    studentCount = course?.students?.length ?? 0;
  }

  const stats = await AttendanceModel.aggregate([
    { $match: matchQuery },
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 }
      }
    }
  ]);

  // set default value
  const absent = stats.find(s => s._id === 'absent')?.count || 0;
  const late = stats.find(s => s._id === 'late')?.count || 0;
  const onTime = stats.find(s => s._id === 'on time')?.count || 0;

  // Out of every attendance that should exist (held classes x students), so an unmarked
  // class does not inflate the rate. notMarked makes the buckets add up to the total.
  const total = heldClassIds.length * studentCount;
  const notMarked = Math.max(0, total - absent - late - onTime);
  const counts = { absent, late, onTime, notMarked };

  const calculatePercentage = (value: number) =>
    total > 0 ? parseFloat(((value / total) * 100).toFixed(2)) : 0;

  return {
    course: courseId,
    student: studentId || "All Students",
    totalDays: total,
    counts,
    percentages: {
      absent: calculatePercentage(absent),
      late: calculatePercentage(late),
      onTime: calculatePercentage(onTime),
      notMarked: calculatePercentage(notMarked),
      attendanceRate: calculatePercentage(onTime + late)
    }
  };
};











// const getCourseAttendanceListFromDB = async (courseId: string, date: string) => {

//   const course = await CourseModel.findById(courseId).populate({
//     path: 'students',
//     select: 'fullName image contact'
//   });

//   if (!course) {
//     throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
//   }


//   const attendanceRecords = await AttendanceModel.find({
//     course: courseId,
//     date: date
//   });


//   const studentList = (course.students as any[]).map((student) => {
//     const record = attendanceRecords.find(
//       (r) => r.student.toString() === student._id.toString()
//     );

//     return {
//       student: student,
//       status: record ? record.status : "Not Marked", 
//       time: record ? "12:00PM" : "--:--"
//     };
//   });


//   const totalStudents = course.students.length;
//   const onTimeCount = studentList.filter(s => s.status === 'on time').length;
//   const lateCount = studentList.filter(s => s.status === 'late').length;
//   const absentCount = studentList.filter(s => s.status === 'absent').length;

//   return {
//     totalStudents,
//     stats: {
//       onTime: { count: onTimeCount, percentage: totalStudents > 0 ? Math.round((onTimeCount / totalStudents) * 100) : 0 },
//       late: { count: lateCount, percentage: totalStudents > 0 ? Math.round((lateCount / totalStudents) * 100) : 0 },
//       absent: { count: absentCount, percentage: totalStudents > 0 ? Math.round((absentCount / totalStudents) * 100) : 0 }
//     },
//     studentList
//   };
// };




const getCourseAttendanceListFromDB = async (classId: string) => {

  const targetClass = await ClassModel.findById(classId);
  if (!targetClass) {
    throw new AppError(httpStatus.NOT_FOUND, 'Class not found');
  }


  const course = await CourseModel.findById(targetClass.course).populate({
    path: 'students',
    select: 'fullName image contact _id'
  });

  if (!course) {
    throw new AppError(httpStatus.NOT_FOUND, 'Associated course not found');
  }


  const attendanceRecords = await AttendanceModel.find({
    class: classId
  });


  const enrolledStudents = (course.students as any[]).filter((s) => s !== null); // deleted accounts

  const studentList = enrolledStudents.map((student) => {

    const record = attendanceRecords.find(
      (r) => r.student.toString() === student._id.toString()
    );

    return {
      student: {
        _id: student._id,
        fullName: student.fullName,
        image: student.image,
        contact: student.contact
      },
      status: record ? record.status : "Not Marked", 
      time: record ? record.time : "--:--", 
      attendanceId: record ? record._id : null
    };
  });


  const totalStudents = enrolledStudents.length;
  const onTimeCount = studentList.filter(s => s.status === 'on time').length;
  const lateCount = studentList.filter(s => s.status === 'late').length;
  const absentCount = studentList.filter(s => s.status === 'absent').length;


  const getPercent = (count: number) => 
    totalStudents > 0 ? parseFloat(((count / totalStudents) * 100).toFixed(2)) : 0;

  return {
    totalStudents,
    stats: {
      onTime: { 
        count: onTimeCount, 
        percentage: getPercent(onTimeCount) 
      },
      late: { 
        count: lateCount, 
        percentage: getPercent(lateCount) 
      },
      absent: { 
        count: absentCount, 
        percentage: getPercent(absentCount) 
      }
    },
    studentList
  };
};

const getClassAttendanceListFromDB = async (classId: string) => {

  const targetClass = await ClassModel.findById(classId);
  if (!targetClass) throw new AppError(httpStatus.NOT_FOUND, 'Class not found');

  
  const course = await CourseModel.findById(targetClass.course).populate({
    path: 'students',
    select: 'fullName image contact _id'
  });

  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Associated course not found');


  const attendanceRecords = await AttendanceModel.find({ class: classId });

 
  const validStudents = (course.students as any[]).filter(s => s !== null);


  const studentList = validStudents.map((student) => {
    const record = attendanceRecords.find(
      (r) => r.student.toString() === student._id.toString()
    );
    return {
      student,
      status: record ? record.status : "Not Marked",
      time: record ? record.time : "--:--",
      attendanceId: record ? record._id : null
    };
  });


  const totalStudents = validStudents.length;
  const onTimeCount = studentList.filter(s => s.status === 'on time').length;
  const lateCount = studentList.filter(s => s.status === 'late').length;
  const absentCount = studentList.filter(s => s.status === 'absent').length;


  const getPercent = (count: number) => 
    totalStudents > 0 ? parseFloat(((count / totalStudents) * 100).toFixed(2)) : 0;

  return {
    totalStudents,
    stats: {
      onTime: { 
        count: onTimeCount, 
        percentage: getPercent(onTimeCount) 
      },
      late: { 
        count: lateCount, 
        percentage: getPercent(lateCount) 
      },
      absent: { 
        count: absentCount, 
        percentage: getPercent(absentCount) 
      }
    },
    studentList 
  };
};


export const AttendanceServices = {
  markAttendanceInDB,
  getAllAttendanceFromDB,
  getStudentAttendanceFromDB,
  getAttendanceStatsFromDB,  getCourseAttendanceListFromDB,getClassAttendanceListFromDB
};