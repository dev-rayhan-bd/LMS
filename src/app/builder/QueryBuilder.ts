import { Query, isObjectIdOrHexString } from 'mongoose';

// Fields a client may never filter, sort or project on (secrets and host-only links).
const FORBIDDEN_FIELDS = new Set([
  'password',
  'verification',
  'fcmToken',
  'zoomAccessToken',
  'zoomRefreshToken',
  'zoomTokenExpiresAt',
  'passwordResetAllowedUntil',
  'passwordResetTokenHash',
  'startUrl',
]);

const CONTROL_PARAMS = new Set(['search', 'sort', 'limit', 'page', 'fields']);

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 500;

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Express turns repeated keys (?a=1&a=2) into arrays; only plain strings are accepted.
const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

const isForbiddenPath = (path: string) => {
  if (!path || path.includes('$') || path.startsWith('__')) return true;
  const root = path.split('.')[0];
  return FORBIDDEN_FIELDS.has(root) || FORBIDDEN_FIELDS.has(path);
};

class QueryBuilder<T> {
  public modelQuery: Query<T[], T>;
  public query: Record<string, unknown>;

  constructor(modelQuery: Query<T[], T>, query: Record<string, unknown>) {
    this.modelQuery = modelQuery;
    this.query = query ?? {};
  }

  private schemaPath(path: string) {
    return this.modelQuery.model.schema.path(path) as any;
  }

  private get page() {
    const page = Math.floor(Number(this.query?.page));
    return Number.isFinite(page) && page >= 1 ? page : 1;
  }

  private get limit() {
    const limit = Math.floor(Number(this.query?.limit));
    if (!Number.isFinite(limit) || limit < 1) return DEFAULT_LIMIT;
    return Math.min(limit, MAX_LIMIT);
  }

  search(searchableFields: string[]) {
    const search = asString(this.query?.search);
    if (search) {
      const pattern = escapeRegex(search);
      this.modelQuery = this.modelQuery.find({
        $or: searchableFields.map((field) => ({
          [field]: { $regex: pattern, $options: 'i' },
        })),
      } as any);
    }
    return this;
  }

  /**
   * Turns query-string values into conditions based on each field's schema type.
   * Unknown fields, secret fields and non-string values are ignored. The conditions are
   * added with $and, so they can only narrow the server's own filter, never replace it.
   */
  filter() {
    const conditions: Record<string, unknown>[] = [];

    for (const [key, rawValue] of Object.entries(this.query)) {
      if (CONTROL_PARAMS.has(key) || isForbiddenPath(key)) continue;
      const raw = asString(rawValue);
      if (raw === null) continue;

      const schemaType = this.schemaPath(key);
      if (!schemaType) continue; // not a stored field (e.g. a virtual): handled by the service, if at all

      const instance: string =
        schemaType.instance === 'Array' ? schemaType.caster?.instance ?? 'Mixed' : schemaType.instance;

      switch (instance) {
        case 'ObjectId':
        case 'ObjectID':
          // A malformed id cannot match anything.
          conditions.push({ [key]: isObjectIdOrHexString(raw) ? raw : { $in: [] } });
          break;
        case 'Number': {
          const value = Number(raw);
          conditions.push({ [key]: Number.isFinite(value) ? value : { $in: [] } });
          break;
        }
        case 'Boolean':
          if (/^(true|false)$/i.test(raw)) conditions.push({ [key]: /^true$/i.test(raw) });
          else conditions.push({ [key]: { $in: [] } });
          break;
        case 'Date': {
          // YYYY-MM-DD matches that whole day in Egypt time (createdAt etc.). Class dates are
          // stored as UTC midnight of their day, which also falls inside that Egypt day.
          const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
          if (day) {
            const start = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
            const end = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1);
            conditions.push({ [key]: { $gte: start, $lt: end } });
          } else {
            const date = new Date(raw);
            conditions.push({ [key]: Number.isNaN(date.getTime()) ? { $in: [] } : date });
          }
          break;
        }
        case 'String': {
          const enumValues: string[] | undefined = schemaType.enumValues;
          if (enumValues && enumValues.length > 0) {
            // Enum fields (status, type, role, ...) match exactly, case-insensitive.
            // A comma-separated list matches any of its values: ?status=pending,blocked
            // (no enum value contains a comma, so a single value behaves as before).
            const values = raw.split(',').map((v) => v.trim()).filter(Boolean);
            conditions.push({
              [key]: { $regex: `^(${values.map(escapeRegex).join('|')})$`, $options: 'i' },
            });
          } else {
            conditions.push({ [key]: { $regex: escapeRegex(raw), $options: 'i' } });
          }
          break;
        }
        default:
          // Mixed / nested types are not filterable from the query string.
          break;
      }
    }

    if (conditions.length > 0) {
      this.modelQuery = this.modelQuery.find({ $and: conditions } as any);
    }
    return this;
  }

  sort() {
    const requested = asString(this.query?.sort);
    const parts = (requested ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter((p) => {
        const field = p.startsWith('-') ? p.slice(1) : p;
        return field !== '' && !isForbiddenPath(field) && !!this.schemaPath(field);
      });
    this.modelQuery = this.modelQuery.sort(parts.length > 0 ? parts.join(' ') : '-createdAt');
    return this;
  }

  paginate() {
    const skip = (this.page - 1) * this.limit;
    this.modelQuery = this.modelQuery.skip(skip).limit(this.limit);
    return this;
  }

  fields() {
    const requested = asString(this.query?.fields);
    const tokens = (requested ?? '')
      .split(',')
      .map((f) => f.trim())
      .filter((f) => {
        const field = f.startsWith('-') ? f.slice(1) : f;
        return field !== '' && !isForbiddenPath(field) && !!this.schemaPath(field);
      });

    // MongoDB cannot mix inclusion and exclusion; inclusion wins if both were sent.
    const includes = tokens.filter((t) => !t.startsWith('-'));
    const selection = includes.length > 0 ? includes : tokens;
    this.modelQuery = this.modelQuery.select(selection.length > 0 ? selection.join(' ') : '-__v');
    return this;
  }

  /**
   * When the client asked for specific fields (inclusion projection), also loads the given
   * paths. Used for virtuals computed from other fields, e.g. task `status` (endDate/endTime).
   */
  includeAlso(paths: string[]) {
    const projection = (this.modelQuery.projection() ?? {}) as Record<string, unknown>;
    const isInclusion = Object.values(projection).some((v) => v === 1 || v === true);
    if (isInclusion) this.modelQuery = this.modelQuery.select(paths.join(' '));
    return this;
  }

  async countTotal() {
    const totalQueries = this.modelQuery.getFilter();
    const total = await this.modelQuery.model.countDocuments(totalQueries);
    const page = this.page;
    const limit = this.limit;
    const totalPage = Math.ceil(total / limit);

    return {
      page,
      limit,
      total,
      totalPage,
    };
  }
}

export default QueryBuilder;
