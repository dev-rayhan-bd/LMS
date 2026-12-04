import { UserModel } from '../modules/User/user.model';
import config from '../config';
import { AttendanceModel } from '../modules/Attendence/attendence.model';
import { ClassModel } from '../modules/Class/class.model';

const seedSuperAdmin = async () => {
  try {
    // Check if any superAdmin already exists
    const existingSuperAdmin = await UserModel.findOne({ role: 'superAdmin' });

    if (existingSuperAdmin) {
      console.log('✅ Super admin already exists. Skipping seed.');
      return;
    }

    // No built-in default credentials: a well-known password would be an open door.
    if (!config.super_admin_email || !config.super_admin_password) {
      console.error(
        '❌ No super admin exists and SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD are not set. ' +
          'Set them in the environment and restart to create the first super admin.',
      );
      return;
    }

    console.log('No super admin found. Creating default super admin...');

    const firstName = config.super_admin_first_name || 'Super';
    const lastName = config.super_admin_last_name || 'Admin';
    const superAdminData = {
      firstName,
      lastName,
      fullName: `${firstName} ${lastName}`,
      email: config.super_admin_email.trim().toLowerCase(),
      password: config.super_admin_password,
      role: 'superAdmin' as const,
      status: 'in-progress',
      fcmToken: '',
      isOtpVerified: true,
    };

    await UserModel.create(superAdminData);

    console.log(`✅ Super admin created successfully with email: ${superAdminData.email}`);
  } catch (error) {
    console.error('❌ Error seeding super admin:', error);
  }
};

/**
 * Emails are now stored lower-case (and looked up lower-case). Older accounts saved with
 * capital letters are converted once, so their owners can still log in. Runs on every
 * start-up and only touches accounts that still need it. If two accounts differ only by
 * letter case, neither is changed and the clash is logged for an admin to resolve.
 */
export const migrateUserEmailsToLowercase = async () => {
  try {
    // Native driver: the schema's lowercase setter must not rewrite this pattern.
    const users = await UserModel.collection
      .find({ email: { $regex: '[A-Z]|^\\s|\\s$' } }, { projection: { email: 1 } })
      .toArray();
    for (const user of users) {
      if (typeof user.email !== 'string') continue;
      const normalized = user.email.trim().toLowerCase();
      const clash = await UserModel.exists({ _id: { $ne: user._id }, email: normalized });
      if (clash) {
        console.error(`❌ Email migration: ${user._id} clashes with another account; left unchanged.`);
        continue;
      }
      await UserModel.collection.updateOne({ _id: user._id }, { $set: { email: normalized } });
    }
    if (users.length > 0) console.log(`✅ Email migration checked ${users.length} account(s).`);
  } catch (error) {
    console.error('❌ Email migration failed:', error);
  }
};

/**
 * Idempotent repair: attendance `date` must be "YYYY-MM-DD" (the class day). Records saved
 * with a long JS date string are set from their class's stored day.
 */
export const migrateAttendanceDates = async () => {
  try {
    const bad = await AttendanceModel.collection
      .find({ date: { $not: /^\d{4}-\d{2}-\d{2}$/ } }, { projection: { class: 1 } })
      .toArray();
    let fixed = 0;
    for (const record of bad) {
      if (!record.class) continue;
      const cls = await ClassModel.collection.findOne({ _id: record.class }, { projection: { date: 1 } });
      if (!(cls?.date instanceof Date) || Number.isNaN(cls.date.getTime())) continue;
      await AttendanceModel.collection.updateOne(
        { _id: record._id },
        { $set: { date: cls.date.toISOString().slice(0, 10) } }
      );
      fixed++;
    }
    if (fixed > 0) console.log(`✅ Attendance date migration fixed ${fixed} record(s).`);
  } catch (error) {
    console.error('❌ Attendance date migration failed:', error);
  }
};

export default seedSuperAdmin;
