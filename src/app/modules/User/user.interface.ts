/* eslint-disable no-unused-vars */
import mongoose, { Model } from "mongoose";
import { USER_ROLE } from "../Auth/auth.constant";

export interface TUser {
  _id?: mongoose.Types.ObjectId;
  firstName: string;
  lastName: string;
  fullName?: string;
  image?: string;
  gender?: string;
  about?: string;
  email: string;
  
  password: string;
  dob?: Date;
  contact?: string;
  verification?: {
    code: string | null;
    expireDate: Date | null;
    attempts?: number;
  };

  status: string;
  statusBeforeBlock?: string | null;
  fcmToken: string;
  passwordChangedAt?: Date;
  passwordResetAllowedUntil?: Date | null;
  passwordResetTokenHash?: string | null;
  role: TUserRole;
zoomAccessToken?: string;
  zoomRefreshToken?: string;
  zoomTokenExpiresAt?: Date;
  isZoomConnected?: boolean;

  createdAt?: Date;
  updatedAt?: Date;
   isOtpVerified:boolean;
parentIds?: mongoose.Types.ObjectId[];
}

export interface IUserMethods {
  comparePassword(candidatePassword: string): Promise<boolean>;
  generateToken(): string;
  compareVerificationCode(userPlaneCode: string): boolean;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface User extends Model<TUser, {}, IUserMethods> {
  //instance methods for checking if the user exist
  isUserExistsByEmail(email: string): Promise<TUser>;
  isUserExistsById(id: string): Promise<TUser>;
  //instance methods for checking password
  isPasswordMatched(
    plainTextPassword: string,
    hashedPassword: string
  ): Promise<boolean>;
  isJWTIssuedBeforePasswordChanged(
    passwordChangedTimestamp: Date,
    jwtIssuedTimestamp: number
  ): boolean;
}
export type TUserRole = keyof typeof USER_ROLE;









































