// Create-only. Never promote an existing account through this command.
const { Client } = require('pg');
const { randomUUID } = require('node:crypto');
const { hashPassword } = require('../dist/auth/password.js');
require('dotenv/config');
async function provision() {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!process.env.DATABASE_URL || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password || password.length < 12 || password.length > 1024) {
    throw new Error();
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    await client.query('INSERT INTO users (id, name, email, password_hash, role, updated_at) VALUES ($1,$2,$3,$4,$5,NOW())',
      [randomUUID(), 'Platform admin', email, await hashPassword(password), 'ADMIN']);
    console.log('Admin account created.');
  } finally { await client.end(); }
}
provision().catch(() => {
  console.error('Creation failed. Check the database configuration, unused email and 12–1024 character password.');
  process.exitCode = 1;
});
