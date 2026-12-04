// Must stay the first import: sets the app time zone (Egypt) before anything uses dates.
import './app/config/timezone';
import { Server } from 'http';

import app from './app';

import mongoose from 'mongoose';
import config from './app/config';
import { startDeadlineChecker } from './app/utils/deadlineChecker';
import seedSuperAdmin, { migrateAttendanceDates, migrateUserEmailsToLowercase } from './app/db/seed';
import { migrateCourseAssistants } from './app/modules/Course/course.utils';

// import { initializeSocket } from './socket';

let server: Server;

async function main() {
  try {
    await mongoose.connect(config.database_url as string);

    // Seed super admin if none exists
    await seedSuperAdmin();

    // Idempotent: copies legacy single assistantId into assistantIds for old courses
    await migrateCourseAssistants();

    // Idempotent: older accounts saved with capital letters in the email
    await migrateUserEmailsToLowercase();

    // Idempotent: attendance dates saved as long date strings
    await migrateAttendanceDates();

    server = app.listen(config.port, () => {
      console.log(`app is listening on port ${config.port}`);
    });

    // Start deadline checker cron (notifies teachers/assistants/parents)
    startDeadlineChecker();

    // initializeSocket(server);
  } catch (err) {
    // Without the database the API cannot work: stop so the host restarts / reports it.
    console.error('❌ Server failed to start:', err);
    process.exit(1);
  }
}
main();

process.on('unhandledRejection', (err) => {
  console.log(`😈 unahandledRejection is detected , shutting down ...`, err);
  if (server) {
    server.close(() => {
      process.exit(1);
    });
  } else {
    process.exit(1);
  }
});

process.on('uncaughtException', (err) => {
  console.log(`😈 uncaughtException is detected , shutting down ...`, err);
  process.exit(1);
});
