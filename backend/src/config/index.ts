import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',

  database: {
    url: process.env.DATABASE_URL || '',
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'dev-secret-change-me',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },

  dhan: {
    clientId: process.env.DHAN_CLIENT_ID || '',
    accessToken: process.env.DHAN_ACCESS_TOKEN || '',
    baseUrl: process.env.DHAN_BASE_URL || 'https://api.dhan.co',
  },

  dataIngestion: {
    cron: process.env.DATA_INGESTION_CRON || '0 2 * * 1-5',
    timezone: process.env.TIMEZONE || 'Asia/Kolkata',
  },

  redis: {
    url: process.env.REDIS_URL || '',
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
  },
} as const;