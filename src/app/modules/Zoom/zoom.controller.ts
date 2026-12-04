import crypto from "crypto";
import { Request, Response } from "express";
import httpStatus from "http-status";
import { isObjectIdOrHexString } from "mongoose";
import catchAsync from "../../utils/catchAsync";
import AppError from "../../errors/AppError";
import { AttendanceModel } from "../Attendence/attendence.model";
import { ClassModel } from "../Class/class.model";
import { CourseModel } from "../Course/course.model";
import { UserModel } from "../User/user.model";
import { ZoomServices } from "./zoom.services";
import { parseTaskDateTime } from "../../utils/taskDateTime";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Zoom signs every webhook: x-zm-signature = "v0=" + HMAC_SHA256(secret, "v0:{timestamp}:{raw body}").
const SIGNATURE_MAX_AGE_SECONDS = 5 * 60;

const isValidZoomSignature = (req: Request, secret: string): boolean => {
  const signature = req.header("x-zm-signature");
  const timestamp = req.header("x-zm-request-timestamp");
  if (!signature || !timestamp || !req.rawBody) return false;

  // Reject replays of old requests.
  const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(ageSeconds) || ageSeconds > SIGNATURE_MAX_AGE_SECONDS) return false;

  const expected =
    "v0=" +
    crypto
      .createHmac("sha256", secret)
      .update(`v0:${timestamp}:${req.rawBody.toString("utf8")}`)
      .digest("hex");

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * zoom webhook handler (for attendance and status updates)
 */
const handleZoomWebhook = catchAsync(async (req: Request, res: Response) => {
  const secretToken = process.env.ZOOM_WEBHOOK_SECRET;
  if (!secretToken) {
    return res.status(httpStatus.SERVICE_UNAVAILABLE).json({
      message: "Zoom webhook secret missing",
    });
  }

  // Only requests really sent by Zoom are processed (this includes URL validation).
  if (!isValidZoomSignature(req, secretToken)) {
    return res.status(httpStatus.UNAUTHORIZED).json({ message: "Invalid Zoom signature" });
  }

  const { event, payload } = req.body ?? {};
  console.log("🚩 ZOOM_WEBHOOK_RECEIVED:", event);

  if (event === "endpoint.url_validation") {
    const plainToken = payload?.plainToken;

    if (!plainToken || typeof plainToken !== "string") {
      return res.status(httpStatus.BAD_REQUEST).json({
        message: "plainToken missing",
      });
    }

    const encryptedToken = crypto
      .createHmac("sha256", secretToken)
      .update(plainToken)
      .digest("hex");

    return res.status(200).json({
      plainToken,
      encryptedToken,
    });
  }

  if (!payload || !payload.object) {
    return res.status(200).send("No action needed for this event structure.");
  }

  const meetingId = payload.object.id?.toString();

  if (event === "meeting.participant_joined" && meetingId) {
    const participant = payload.object.participant ?? {};

    const rawEmail = participant.email || participant.user_email;
    const studentEmail = typeof rawEmail === "string" && rawEmail.trim() ? rawEmail.trim().toLowerCase() : null;
    const studentName =
      typeof participant.user_name === "string" && participant.user_name.trim() ? participant.user_name.trim() : null;
    const joinTime = new Date(participant.join_time);

    let student = null;
    const targetClass = await ClassModel.findOne({ zoomMeetingId: meetingId });

    if (studentEmail) {
      student = await UserModel.findOne({ email: studentEmail, role: "student" });
    } else if (studentName) {
      // Zoom did not send an email: fall back to an exact (case-insensitive) name match.
      const byName = await UserModel.find({
        fullName: { $regex: `^${escapeRegex(studentName)}$`, $options: "i" },
        role: "student",
      }).limit(2);
      // Two students with the same name cannot be told apart, so neither is marked.
      student = byName.length === 1 ? byName[0] : null;
    }

    if (!targetClass) console.log("❌ ZOOM: no class found for this meeting ID.");
    if (!student) console.log("❌ ZOOM: participant could not be matched to a single student.");

    if (targetClass && student && !Number.isNaN(joinTime.getTime())) {
      // Only students enrolled in the class's course get attendance.
      const enrolled = await CourseModel.exists({ _id: targetClass.course, students: student._id });

      if (enrolled) {
        const classDateStr = targetClass.date.toISOString().split("T")[0];
        const scheduledStartTime = parseTaskDateTime(classDateStr, targetClass.time);
        const bufferThreshold = scheduledStartTime
          ? new Date(scheduledStartTime.getTime() + 15 * 60000)
          : null;

        const attendanceStatus: "on time" | "late" =
          bufferThreshold && joinTime > bufferThreshold ? "late" : "on time";

        // $setOnInsert: the first join creates the record; a later rejoin, or a status a
        // teacher already set by hand, is never overwritten.
        await AttendanceModel.updateOne(
          { class: targetClass._id, student: student._id },
          {
            $setOnInsert: {
              class: targetClass._id,
              course: targetClass.course,
              student: student._id,
              status: attendanceStatus,
              date: classDateStr,
              time: joinTime.toLocaleTimeString("en-US", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: true,
              }),
              markedBy: targetClass.createdBy,
            },
          },
          { upsert: true },
        );
      } else {
        console.log("❌ ZOOM: participant is not enrolled in this class's course.");
      }
    }
  }

  if (meetingId) {
    if (event === "meeting.started") {
      await ClassModel.findOneAndUpdate(
        { zoomMeetingId: meetingId },
        { zoomStatus: "started" },
      );
    }
    if (event === "meeting.ended") {
      await ClassModel.findOneAndUpdate(
        { zoomMeetingId: meetingId },
        { zoomStatus: "ended" },
      );
    }
    if (event === "recording.completed") {
      const playUrl = payload.object.share_url;
      await ClassModel.findOneAndUpdate(
        { zoomMeetingId: meetingId },
        { recordingLink: typeof playUrl === "string" ? playUrl : null, zoomStatus: "recorded" },
      );
    }
  }

  res.status(200).send();
});

/**
 * zoom oAUTH connection
 */
const zoomCallback = catchAsync(async (req: Request, res: Response) => {
  const { code, state } = req.query; // state = teacher userId

  if (typeof code !== "string" || typeof state !== "string" || !code || !state) {
    return res
      .status(400)
      .send("Invalid callback: missing code or teacher ID.");
  }

  // Only a real teacher / assistant account can be linked to Zoom.
  const user = isObjectIdOrHexString(state)
    ? await UserModel.findOne({ _id: state, role: { $in: ["teacher", "assistant"] } }).select("_id")
    : null;
  if (!user) {
    return res.status(400).send("Invalid callback: unknown teacher.");
  }

  try {
    await ZoomServices.exchangeCodeForToken(state, code);
  } catch {
    throw new AppError(httpStatus.BAD_GATEWAY, "Could not connect your Zoom account. Please try again.");
  }

  res.send(`
    <html>
      <head>
        <title>Zoom Connected</title>
        <style>
          body { display: flex; justify-content: center; align-items: center; height: 100vh; font-family: sans-serif; text-align: center; }
          h1 { color: #2D8CFF; }
          p { color: #4CAF50; font-size: 18px; }
        </style>
        <script>

          setTimeout(function() {
            window.location.href = "educology://zoom-success";
          }, 2000);
        </script>
      </head>
      <body>
        <div>
          <h1>Educology Zoom Integration</h1>
          <p>Success! Your Zoom account is now connected.</p>
          <p>Redirecting you back to the app...</p>
          <br>
          <a href="educology://zoom-success" style="text-decoration: none; color: blue;">Click here if you are not redirected automatically</a>
        </div>
      </body>
    </html>
  `);
});

export const ZoomControllers = {
  handleZoomWebhook,
  zoomCallback,
};
