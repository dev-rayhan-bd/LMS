import axios from 'axios';
import { APP_TIMEZONE } from '../../config/timezone';
import { UserModel } from '../User/user.model';
import AppError from '../../errors/AppError';
import httpStatus from 'http-status';

const ZOOM_OAUTH_ENDPOINT = 'https://zoom.us/oauth/token';


const exchangeCodeForToken = async (userId: string, code: string) => {
  const auth = Buffer.from(`${process.env.ZOOM_CLIENT_ID}:${process.env.ZOOM_CLIENT_SECRET}`).toString('base64');
  const response = await axios.post(ZOOM_OAUTH_ENDPOINT, null, {
    params: {
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: process.env.ZOOM_REDIRECT_URL,
    },
    headers: { Authorization: `Basic ${auth}` },
  });

  const { access_token, refresh_token, expires_in } = response.data;
  await UserModel.findByIdAndUpdate(userId, {
    zoomAccessToken: access_token,
    zoomRefreshToken: refresh_token,
    zoomTokenExpiresAt: new Date(Date.now() + expires_in * 1000),
    isZoomConnected: true
  });
};

// token auto refresh logic when access token is about to expire (within 5 minutes) or already expired
// One refresh at a time per user: Zoom refresh tokens are single-use, so two parallel
// refreshes would make the second one fail and disconnect the account.
const refreshInFlight = new Map<string, Promise<string>>();

const getValidAccessToken = async (userId: string): Promise<string> => {
  const pending = refreshInFlight.get(userId);
  if (pending) return pending;
  const promise = getValidAccessTokenUncached(userId).finally(() => refreshInFlight.delete(userId));
  refreshInFlight.set(userId, promise);
  return promise;
};

const getValidAccessTokenUncached = async (userId: string): Promise<string> => {
  const user = await UserModel.findById(userId);
  if (!user || !user.zoomRefreshToken) throw new AppError(httpStatus.BAD_REQUEST, "Zoom not connected. Please connect your Zoom account first.");

  //if access token is still valid for more than 5 minutes, return it
  if (user.zoomTokenExpiresAt && user.zoomTokenExpiresAt > new Date(Date.now() + 5 * 60 * 1000)) {
    return user.zoomAccessToken as string;
  }

  try {
    const auth = Buffer.from(`${process.env.ZOOM_CLIENT_ID}:${process.env.ZOOM_CLIENT_SECRET}`).toString('base64');
    const response = await axios.post(ZOOM_OAUTH_ENDPOINT, null, {
      params: { grant_type: 'refresh_token', refresh_token: user.zoomRefreshToken },
      headers: { Authorization: `Basic ${auth}` },
    });

    const { access_token, refresh_token, expires_in } = response.data;
    await UserModel.findByIdAndUpdate(userId, {
      zoomAccessToken: access_token,
      zoomRefreshToken: refresh_token,
      zoomTokenExpiresAt: new Date(Date.now() + expires_in * 1000),
    });
    return access_token;
  } catch (error) {
    // If refreshing the token fails, mark Zoom as disconnected
    await UserModel.findByIdAndUpdate(userId, {
      isZoomConnected: false,
    });
    throw new AppError(httpStatus.BAD_REQUEST, "Zoom session expired or invalid. Please reconnect your Zoom account.");
  }
};


const createZoomMeeting = async (userId: string, classTitle: string, startTime: string) => {
  
  const token = await getValidAccessToken(userId);
  try {
    const response = await axios.post('https://api.zoom.us/v2/users/me/meetings', {
      topic: classTitle,
      type: 2,
      start_time: startTime,
      timezone: APP_TIMEZONE,
      duration: 60,
      settings: {
        join_before_host: false, 
        waiting_room: true,      
        host_video: true,
        participant_video: true,
        mute_upon_entry: true,
        auto_recording: 'cloud', 
  
        approval_type: 0,       
        registration_type: 1,   
        enforce_login: false
      }
    }, {
      headers: { Authorization: `Bearer ${token}` }
    });
    return {
      join_url: response.data.registration_url || response.data.join_url,
      start_url: response.data.start_url, 
      id: response.data.id,
      registration_url: response.data.registration_url
    };
  } catch (error: any) {
    if (error.response && error.response.data) {
      console.error("Zoom API Error:", JSON.stringify(error.response.data, null, 2));
      // A Zoom-side failure is a gateway error for our client (Zoom's 401 must not look like our own 401).
      throw new AppError(httpStatus.BAD_GATEWAY, `Zoom API Error: ${error.response.data.message || 'request failed'}`);
    }
    throw new AppError(httpStatus.INTERNAL_SERVER_ERROR, "Failed to create Zoom meeting");
  }
};

export const ZoomServices = { exchangeCodeForToken, getValidAccessToken, createZoomMeeting };