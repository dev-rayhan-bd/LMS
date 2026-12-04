/* eslint-disable @typescript-eslint/no-explicit-any */
import { Request, Response } from 'express';
import nodemailer, { SendMailOptions, SentMessageInfo } from 'nodemailer';  
import httpStatus from 'http-status';

import AppError from '../../errors/AppError';
import config from '../../config';
import { sendNotificationToAdmins } from '../../utils/sendNotification';

const sendMessage = async (req: Request, res: Response): Promise<void> => {
  try {
    const { subject, email, message } = req.body;

    const isText = (v: unknown, max: number) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
    if (!isText(subject, 200) || !isText(email, 254) || !isText(message, 5000)) {
      res.status(httpStatus.BAD_REQUEST).json({
        success: false,
        message: 'All fields are required.',
      });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(httpStatus.BAD_REQUEST).json({
        success: false,
        message: 'Please provide a valid email address.',
      });
      return;
    }

    // create transporter
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: config.SMTP_USER, // your app's email (sender)
        pass: config.SMTP_PASS,
      },
    });

    const mailOptions: SendMailOptions = {
      from: `<${config.SMTP_USER}>`,
      to: process.env.CONTACT_RECEIVER_EMAIL || config.SMTP_USER,
      subject:` ${subject}`,
      text: `
You received a new message from your app contact form:

Email: ${email}

Message:
${message}
      `,
      // replyTo: email, 
    };

    const info: SentMessageInfo = await transporter.sendMail(mailOptions);

    console.log('Message sent: %s', info.messageId);

    // Notify before responding, so nothing runs after the response has been sent.
    await sendNotificationToAdmins(
      'New Contact Inquiry 📧',
      `You have a new message from ${email}.`,
      'general'
    );

    res.status(httpStatus.OK).json({
      success: true,
      message: 'Message sent successfully.',
    });
  } catch (error: any) {
    console.error('Error sending email:', error);
    throw new AppError(httpStatus.INTERNAL_SERVER_ERROR, 'Error sending email.');
  }
};

export const contactControllers = { sendMessage };
