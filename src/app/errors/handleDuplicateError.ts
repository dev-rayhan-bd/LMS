/* eslint-disable @typescript-eslint/no-explicit-any */


import { TErrorSources, TGenericErrorResponse } from '../interface/error';






const handleDuplicateError = (err: any): TGenericErrorResponse => {
  // Name the duplicated field(s) without echoing the stored values back to the client.
  const fields = Object.keys(err?.keyValue ?? err?.keyPattern ?? {});
  const label = fields.length ? fields.join(', ') : 'value';

  const errorSources: TErrorSources = [
    {
      path: fields[0] ?? '',
      message: `A record with this ${label} already exists`,
    },
  ];

  return {
    statusCode: 409,
    message: 'Duplicate value',
    errorSources,
  };
};

export default handleDuplicateError;
