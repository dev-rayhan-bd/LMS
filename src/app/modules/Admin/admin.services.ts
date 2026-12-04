import { UserModel } from "../User/user.model";
import { APP_TIMEZONE } from "../../config/timezone";

const getAdminDashboardStatsFromDB = async (year: number) => {
  
  const [totalTeacher, totalAssistant, totalStudent, totalParents] = await Promise.all([
    UserModel.countDocuments({ role: 'teacher' }),
    UserModel.countDocuments({ role: 'assistant' }),
    UserModel.countDocuments({ role: 'student' }),
    UserModel.countDocuments({ role: 'parent' }),
  ]);

  // aggregation(Monthly Growth)
  // Whole calendar year in Egypt time, the same zone $month below groups by.
  const safeYear = Number.isInteger(year) && year >= 1970 && year <= 9999 ? year : new Date().getFullYear();
  const startOfYear = new Date(safeYear, 0, 1);
  const startOfNextYear = new Date(safeYear + 1, 0, 1);

  const growthData = await UserModel.aggregate([
    {
      $match: {
        role: 'student',
        createdAt: { $gte: startOfYear, $lt: startOfNextYear }
      }
    },
    {
      $group: {
        _id: { $month: { date: "$createdAt", timezone: APP_TIMEZONE } },
        count: { $sum: 1 }
      }
    },
    { $sort: { "_id": 1 } }
  ]);

  // 
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  
  const studentGrowthChart = monthNames.map((month, index) => {
    const monthData = growthData.find(d => d._id === index + 1);
    return {
      month,
      count: monthData ? monthData.count : 0
    };
  });

  return {
    topCards: {
      totalTeacher,
      totalAssistant,
      totalStudent,
      totalParents
    },
    studentGrowthChart
  };
};

export const AdminServices = {
  getAdminDashboardStatsFromDB
};