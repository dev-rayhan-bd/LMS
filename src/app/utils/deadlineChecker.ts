import cron from 'node-cron';
import { TaskModel } from '../modules/Task/task.model';
import { SubmissionModel } from '../modules/Submission/submission.model';
import { CourseModel } from '../modules/Course/course.model';
import { UserModel } from '../modules/User/user.model';
import { sendPushNotification } from './sendNotification';
import { parseTaskDateTime } from './taskDateTime';

type TNotificationType = 'task' | 'class' | 'announcement' | 'result' | 'general';

/**
 * Finds all overdue tasks where deadline has passed,
 * checks which students haven't submitted,
 * and notifies teacher / assistant / parents.
 */
let isRunning = false;

const pad = (n: number) => String(n).padStart(2, '0');

const checkOverdueTasks = async () => {
  // A slow run must not overlap the next one (that could notify twice).
  if (isRunning) return;
  isRunning = true;
  try {
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    // Not notified yet and due today or earlier (YYYY-MM-DD strings compare correctly).
    const tasks = await TaskModel.find({ deadlineNotified: { $ne: true }, endDate: { $lte: today } });

    for (const task of tasks) {
     let claimedTask = false;
     let sentAny = false;
     try {
      // Build deadline Date from task's string fields (YYYY-MM-DD + HH:mm)
      const endDateTime = parseTaskDateTime(task.endDate, task.endTime);

      // A deadline that cannot be read will never pass: mark it so it is not refetched forever.
      if (!endDateTime) {
        await TaskModel.updateOne({ _id: task._id }, { $set: { deadlineNotified: true } });
        continue;
      }
      // Due today, but later than now.
      if (now <= endDateTime) continue;

      // Claim the task atomically, so only one run (or server instance) sends its alerts.
      const claimed = await TaskModel.findOneAndUpdate(
        { _id: task._id, deadlineNotified: { $ne: true } },
        { $set: { deadlineNotified: true } }
      );
      if (!claimed) continue;
      claimedTask = true;

      // Resolve the course (need teacherId, assistantId, students)
      const course = await CourseModel.findById(task.course)
        .select('teacherId assistantId assistantIds students className subjectName');
      if (!course) continue; // course deleted: nothing to notify (task stays claimed)

      // Find students who already submitted for this task
      const submissions = await SubmissionModel.find({ task: task._id }).select('student');
      const submittedIds = new Set(
        submissions.filter((s) => s.student).map((s) => s.student.toString())
      );

      // Find students who have NOT submitted
      const enrolledStudents = (course.students || []) as any[];
      const missingStudents = enrolledStudents.filter(
        (sid: any) => !submittedIds.has(sid.toString())
      );

      // Nothing to notify if everyone submitted
      if (missingStudents.length === 0) continue;
      // From here on alerts go out; the task must stay claimed so nobody is notified twice.
      sentAny = true;

      const taskTypeLabel = task.type === 'exam' ? 'Exam' : 'Homework';
      const title = `⚠️ ${taskTypeLabel} Deadline Passed`;
      const message = `${missingStudents.length} student(s) in ${course.className} - ${course.subjectName} have NOT submitted "${task.title}".`;

      // ──────────────────────────────────────────────
      // 1) Notify Teacher
      // ──────────────────────────────────────────────
      if (course.teacherId) {
        await sendPushNotification(
          course.teacherId.toString(),
          title,
          message,
          'general' as TNotificationType
        );
      }

      // ──────────────────────────────────────────────
      // 2) Notify Assistant
      // ──────────────────────────────────────────────
      // Every assigned assistant is notified once (falls back to the legacy field).
      const assistantIdsToNotify = new Set<string>(
        (course.assistantIds && course.assistantIds.length > 0
          ? course.assistantIds
          : course.assistantId
            ? [course.assistantId]
            : []
        ).map((id) => id.toString())
      );
      for (const assistantId of assistantIdsToNotify) {
        await sendPushNotification(
          assistantId,
          title,
          message,
          'general' as TNotificationType
        );
      }

      // ──────────────────────────────────────────────
      // 3) Notify Parents of missing students
      // ──────────────────────────────────────────────
      for (const studentId of missingStudents) {
        const student = await UserModel.findById(studentId)
          .select('fullName parentIds');

        if (student && student.parentIds && student.parentIds.length > 0) {
          const parentMsg = `${student.fullName || 'Your child'} has NOT submitted "${task.title}" (${taskTypeLabel}) for ${course.className} - ${course.subjectName}. Deadline has passed.`;

          for (const parentId of student.parentIds) {
            await sendPushNotification(
              parentId.toString(),
              title,
              parentMsg,
              'general' as TNotificationType
            );
          }
        }
      }

      console.log(
        `⏰ [DeadlineChecker] Notified about "${task.title}" — ${missingStudents.length} missing submission(s)`
      );

     } catch (error) {
      // One bad task must not stop the others.
      console.error(`❌ [DeadlineChecker] Task ${task._id} failed:`, error);
      // Nothing was sent yet: release the claim so the next run tries again.
      if (claimedTask && !sentAny) {
        await TaskModel.updateOne({ _id: task._id }, { $set: { deadlineNotified: false } }).catch(() => undefined);
      }
     }
    }
  } catch (error) {
    console.error('❌ [DeadlineChecker] Error:', error);
  } finally {
    isRunning = false;
  }
};

/**
 * Start the deadline checker cron job.
 * Runs every 10 minutes.
 */
export const startDeadlineChecker = () => {
  // Run every 10 minutes
  cron.schedule('*/10 * * * *', () => {
    console.log('⏰ [DeadlineChecker] Running scheduled check...');
    checkOverdueTasks();
  });

  console.log('⏰ [DeadlineChecker] Cron job registered (every 10 minutes)');
};
