// import admin from 'firebase-admin';
// import { NotificationModel } from '../modules/Notification/notification.model';
// import { UserModel } from '../modules/User/user.model';
// import { CourseModel } from '../modules/Course/course.model';

// type TNotificationType = 'task' | 'class' | 'announcement' | 'result' | 'general';
// export const sendPushNotification = async (
//   receiverId: string,
//   title: string,
//   message: string,
//   type: TNotificationType
// ) => {
//   try {
//     // 1. Save to Database for in-app notification list
//     await NotificationModel.create({
//      user: receiverId,
//       title,
//       message,
//       type
//     });

//     // 2. Send Push Notification via FCM
//     const user = await UserModel.findById(receiverId).select('fcmToken');
    
//     if (user && user.fcmToken) {
//       const payload = {
//         notification: { title, body: message },
//              apns: {
//     payload: {
//       aps: {
//         sound: "default", 
//         badge: 1,        
//       },
//     },
//   },

//   android: {
//     notification: {
//       sound: "default",
//     },
//   },
//         token: user.fcmToken,
//       };
//       await admin.messaging().send(payload);
//     }
//   } catch (error) {
//     console.error("FCM Notification Error:", error);
//   }
// };


// export const sendNotificationToCourse = async (
//   courseId: string,
//   title: string,
//   message: string,
//   type: TNotificationType
// ) => {
//   const course = await CourseModel.findById(courseId).populate('students');
//   if (course && course.students) {
//     await Promise.all(
//       course.students.map((student: any) => 
//         sendPushNotification(student._id.toString(), title, message, type)
//       )
//     );
//   }
// }; 

// // New Method Added
// export const sendNotificationToAdmins = async (
//   title: string,
//   message: string,
//   type: TNotificationType
// ) => {
//   try {
//     const admins = await UserModel.find({ role: 'superAdmin' });
//     if (admins && admins.length > 0) {
//       await Promise.all(
//         admins.map((adminUser) =>
//           sendPushNotification(adminUser._id.toString(), title, message, type)
//         )
//       );
//     }
//   } catch (error) {
//     console.error("Admin Notification Error:", error);
//   }
// };
// // Helper to notify a linked parent
// export const notifyParentOfStudent = async (
//   studentId: string,
//   title: string,
//   message: string,
//   type: 'task' | 'class' | 'announcement' | 'result' | 'general'
// ) => {
//   const student = await UserModel.findById(studentId).select('parentId fullName');
//   if (student && student.parentId) {
//     await sendPushNotification(
//       student.parentId.toString(),
//       title,
//       message.replace("[StudentName]", student.fullName || "Your child"),
//       type
//     );
//   }
// };
import admin from 'firebase-admin';
import { NotificationModel } from '../modules/Notification/notification.model';
import { UserModel } from '../modules/User/user.model';
import { CourseModel } from '../modules/Course/course.model';

// --- এই অংশটুকু নতুন যোগ করা হয়েছে (ইনিশিয়ালাইজেশন) ---
if (!admin.apps.length) {
  try {
    const configString = process.env.FIREBASE_CONFIG;
    if (configString) {
      let cleanConfigString = configString.trim();
      if (cleanConfigString.startsWith("'") && cleanConfigString.endsWith("'")) {
        cleanConfigString = cleanConfigString.slice(1, -1);
      }
      const serviceAccount = JSON.parse(cleanConfigString);
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
      console.log("✅ Firebase Admin Initialized Successfully");
    } else {
      console.error("❌ FIREBASE_CONFIG is missing in Vercel Environment Variables");
    }
  } catch (error) {
    console.error("❌ Firebase Initialization Error:", error);
  }
}
// --- নতুন অংশ শেষ ---

type TNotificationType = 'task' | 'class' | 'announcement' | 'result' | 'general';

export const sendPushNotification = async (
  receiverId: string,
  title: string,
  message: string,
  type: TNotificationType
) => {
  try {
    // 1. Save to Database for in-app notification list
    await NotificationModel.create({
      user: receiverId, // আপনার মডেলে যদি 'user' ফিল্ড থাকে তবে এটি ঠিক আছে
      title,
      message,
      type
    });

    // 2. Send Push Notification via FCM
    const user = await UserModel.findById(receiverId).select('fcmToken');
    
    if (user && user.fcmToken) {
      const payload = {
        notification: { title, body: message },
        apns: {
          payload: {
            aps: {
              sound: "default", 
              badge: 1,        
            },
          },
        },
        android: {
          notification: {
            sound: "default",
          },
        },
        token: user.fcmToken,
      };
      if (!admin.apps.length) return; // Firebase not configured: the in-app notification is still saved
      try {
        await admin.messaging().send(payload);
      } catch (error: any) {
        const code = error?.errorInfo?.code ?? error?.code;
        // The device token is dead (app uninstalled / token rotated): stop sending to it.
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          await UserModel.updateOne(
            { _id: receiverId, fcmToken: user.fcmToken },
            { $set: { fcmToken: '' } },
          );
        } else {
          throw error;
        }
      }
    }
  } catch (error: any) {
    console.error("FCM Notification Error:", error?.message ?? error);
  }
};


export const sendNotificationToCourse = async (
  courseId: string,
  title: string,
  message: string,
  type: TNotificationType
) => {
  try {
    const course = await CourseModel.findById(courseId).select('students').lean();
    if (course && course.students) {
      await Promise.all(
        course.students.map((studentId: any) =>
          sendPushNotification(studentId.toString(), title, message, type)
        )
      );
    }
  } catch (error: any) {
    console.error("Course Notification Error:", error?.message ?? error);
  }
};

// Notify parents of all students enrolled in a course
export const notifyParentsOfCourseStudents = async (
  courseId: string,
  title: string,
  message: string,
  type: TNotificationType
) => {
  try {
    const course = await CourseModel.findById(courseId).populate({
      path: 'students',
      select: 'parentIds fullName',
    });
    if (course && course.students) {
      const notificationPromises: Promise<void>[] = [];
      for (const student of course.students as any[]) {
        if (student.parentIds && student.parentIds.length > 0) {
          for (const parentId of student.parentIds) {
            notificationPromises.push(
              sendPushNotification(
                parentId.toString(),
                title.replace("[StudentName]", student.fullName || "Your child"),
                message.replace("[StudentName]", student.fullName || "Your child"),
                type
              )
            );
          }
        }
      }
      await Promise.all(notificationPromises);
    }
  } catch (error: any) {
    console.error("Parent Notification Error:", error?.message ?? error);
  }
};

// Notify all parents of a student when their profile changes
export const notifyParentsOfProfileChange = async (
  studentId: string,
  changedFields: string[]
) => {
  try {
    const student = await UserModel.findById(studentId).select('parentIds fullName');
    if (student && student.parentIds && student.parentIds.length > 0) {
      const fieldList = changedFields.join(', ');
      await Promise.all(
        student.parentIds.map((parentId) =>
          sendPushNotification(
            parentId.toString(),
            'Profile Updated 📝',
            `${student.fullName || "Your child"}'s profile has been updated. Changed: ${fieldList}.`,
            'general'
          )
        )
      );
    }
  } catch (error: any) {
    console.error("Parent Notification Error:", error?.message ?? error);
  }
};

export const sendNotificationToAdmins = async (
  title: string,
  message: string,
  type: TNotificationType
) => {
  try {
    const admins = await UserModel.find({ role: 'superAdmin' });
    if (admins && admins.length > 0) {
      await Promise.all(
        admins.map((adminUser) =>
          sendPushNotification(adminUser._id.toString(), title, message, type)
        )
      );
    }
  } catch (error) {
    console.error("Admin Notification Error:", error);
  }
};

export const notifyParentOfStudent = async (
  studentId: string,
  title: string,
  message: string,
  type: 'task' | 'class' | 'announcement' | 'result' | 'general'
) => {
  try {
    const student = await UserModel.findById(studentId).select('parentIds fullName');
    if (student && student.parentIds && student.parentIds.length > 0) {
      await Promise.all(
        student.parentIds.map((parentId) =>
          sendPushNotification(
            parentId.toString(),
            title.replace("[StudentName]", student.fullName || "Your child"),
            message.replace("[StudentName]", student.fullName || "Your child"),
            type
          )
        )
      );
    }
  } catch (error: any) {
    console.error("Parent Notification Error:", error?.message ?? error);
  }
};
