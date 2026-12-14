import express from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { googleDisplayName, googleSignInError, isGoogleOnlyAccount, normalizeEmail, OAUTH_PASSWORD, validateEmail, validateSignup } from '../validators/auth.js';
import { getSupabaseUser } from '../services/supabase.js';
import { sendOtpEmail } from '../services/email.js';

const router = express.Router();
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many login or signup attempts. Try again later.' },
});
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many verification attempts. Try again later.' },
});
const complaintLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many complaints submitted. Try again later.' },
});

const AUTH_USER_COLUMNS = 'id, name, email, role, password_hash, password_salt, email_verified, suspended, suspension_reason, google_sub, otp_code, otp_expires_at, deletion_requested_at';

function createOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function queueEmail(task) {
  setImmediate(() => {
    Promise.resolve()
      .then(task)
      .catch((error) => console.error(`Background email failed: ${error.message}`));
  });
}

export default function authRoutes({ pool, hashPassword, validPassword, newToken, publicUser, databaseMessage, mailer }) {
  const createSession = async (userId) => {
    const session = newToken();
    await pool.query(
      "INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '90 days')",
      [userId, session],
    );
    return session;
  };

  const issueOtp = async (user) => {
    const otp = createOtp();
    const otpExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await pool.query('UPDATE users SET otp_code = $1, otp_expires_at = $2 WHERE id = $3', [otp, otpExpiresAt, user.id]);
    await sendOtpEmail(mailer, { to: user.email, name: user.name, otp });
  };

  router.post('/signup', authLimiter, async (req, res) => {
    const { name, email, password, role = 'customer' } = req.body;
    if (req.body.acceptedTerms !== true) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'You must accept the Terms and Conditions to register.' });
    }
    const validationError = validateSignup({ name, email, password, role });
    if (validationError) return res.status(400).json({ code: 'VALIDATION_ERROR', message: validationError });
    if (!mailer) {
      return res.status(503).json({ message: 'Email verification is not configured. Add BREVO_API_KEY and BREVO_SENDER_EMAIL to the backend environment.' });
    }

    try {
      const [{ salt, hash }, otp] = await Promise.all([hashPassword(password), Promise.resolve(createOtp())]);
      const otpExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const result = await pool.query(
        `INSERT INTO users (
          name, email, password_hash, password_salt, role, email_verified, phone_verified,
          accepted_terms, accepted_terms_at, accepted_terms_version, otp_code, otp_expires_at
        ) VALUES ($1, $2, $3, $4, $5, FALSE, TRUE, TRUE, NOW(), $6, $7, $8)
        RETURNING id, name, email, role`,
        [name.trim(), normalizeEmail(email), hash, salt, role, '2026-11-24', otp, otpExpiresAt],
      );
      const user = result.rows[0];

      // Respond first, then send email so signup feels instant.
      res.status(201).json({
        verificationRequired: true,
        otpRequired: true,
        email: user.email,
        message: 'Check your email for a 6-digit OTP. It expires in 24 hours.',
      });

      queueEmail(() => sendOtpEmail(mailer, { to: user.email, name: user.name, otp }));
    } catch (error) {
      if (res.headersSent) {
        console.error(`Signup post-response error: ${error.message}`);
        return;
      }
      res.status(error.code === '23505' ? 409 : 500).json({
        message: error.code === '23505' ? 'That email is already registered.' : databaseMessage(error),
      });
    }
  });

  router.post('/verify-otp', otpLimiter, async (req, res) => {
    const otp = String(req.body.otp || req.body.token || '').trim();
    const email = normalizeEmail(req.body.email || '');
    if (!/^\d{6}$/.test(otp) || !email) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter the email address and 6-digit OTP from your email.' });
    }

    try {
      const existing = (await pool.query(
        `SELECT id, otp_code, otp_expires_at, suspended, suspension_reason, deletion_requested_at
         FROM users WHERE email = $1 LIMIT 1`,
        [email],
      )).rows[0];
      const expired = !existing?.otp_expires_at || new Date(existing.otp_expires_at).getTime() <= Date.now();
      if (!existing || expired || !otpMatches(existing.otp_code, otp)) {
        return res.status(400).json({ message: 'Invalid or expired OTP. Request a new code if needed.' });
      }
      const gate = accountGate(existing);
      if (gate) return sendAccountGate(res, gate);

      const session = newToken();
      const result = await pool.query(
        `WITH verified AS (
           UPDATE users
           SET email_verified = TRUE, otp_code = NULL, otp_expires_at = NULL
           WHERE id = $1 AND otp_code = $2 AND otp_expires_at > NOW()
             AND suspended = FALSE AND deletion_requested_at IS NULL
           RETURNING id, name, email, role
         ), created_session AS (
           INSERT INTO sessions (user_id, token, expires_at)
           SELECT id, $3, NOW() + INTERVAL '90 days' FROM verified
           RETURNING user_id
         )
         SELECT verified.id, verified.name, verified.email, verified.role
         FROM verified JOIN created_session ON created_session.user_id = verified.id`,
        [existing.id, existing.otp_code, session],
      );
      if (!result.rowCount) return res.status(400).json({ message: 'Invalid or expired OTP. Request a new code if needed.' });
      res.json({ token: session, user: publicUser(result.rows[0]), emailVerified: true });
    } catch (error) {
      res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.post('/resend-verification', otpLimiter, async (req, res) => {
    const email = normalizeEmail(req.body.email || '');
    const validationError = validateEmail(email);
    if (validationError) return res.status(400).json({ code: 'VALIDATION_ERROR', message: validationError });

    try {
      const user = (await pool.query(
        `SELECT id, name, email, email_verified
         FROM users
         WHERE email = $1 AND role IN ('customer', 'artisan')
         LIMIT 1`,
        [email],
      )).rows[0];

      res.json({ message: 'If that account needs verification, a new OTP has been sent.' });

      if (user && !user.email_verified && mailer) {
        queueEmail(() => issueOtp(user));
      }
    } catch (error) {
      if (!res.headersSent) res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.get('/verify-email', async (req, res) => {
    const token = String(req.query.token || '');
    if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).send(verificationResultPage(false));
    try {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const result = await pool.query(
        `UPDATE users AS u
         SET email_verified = TRUE
         FROM email_verification_tokens AS t
         WHERE u.id = t.user_id AND t.token_hash = $1 AND t.expires_at > NOW()
         RETURNING u.id`,
        [tokenHash],
      );
      if (!result.rows[0]) return res.status(400).send(verificationResultPage(false));
      await pool.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [result.rows[0].id]);
      res.send(verificationResultPage(true));
    } catch {
      res.status(500).send(verificationResultPage(false));
    }
  });

  router.post('/login', authLimiter, async (req, res) => {
    const emailError = validateEmail(req.body.email);
    if (emailError || !req.body.password) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: emailError || 'Enter your password.' });
    }

    try {
      const user = (await pool.query(
        `SELECT ${AUTH_USER_COLUMNS} FROM users WHERE email = $1 LIMIT 1`,
        [normalizeEmail(req.body.email || '')],
      )).rows[0];

      if (!user) {
        await validPassword(req.body.password || '', OAUTH_PASSWORD.salt, OAUTH_PASSWORD.hash);
        return res.status(401).json({ code: 'ACCOUNT_NOT_FOUND', message: 'Account not found. Please sign up instead.' });
      }
      if (isGoogleOnlyAccount(user)) {
        const gate = accountGate(user);
        if (gate) return sendAccountGate(res, gate);
        return res.status(401).json({
          code: 'USE_GOOGLE',
          message: 'This account uses Google sign-in. Continue with Google instead of a password.',
        });
      }
      const passwordOk = await validPassword(req.body.password || '', user.password_salt, user.password_hash);
      if (!passwordOk) {
        return res.status(401).json({
          message: user.google_sub
            ? 'Password is incorrect. This email is also linked to Google, so you can continue with Google.'
            : 'Password is incorrect.',
        });
      }
      const gate = accountGate(user);
      if (gate) return sendAccountGate(res, gate);
      if (!user.email_verified) {
        return res.status(403).json({
          message: 'Verify your email with the OTP we sent before logging in, or request a new code.',
          code: 'EMAIL_NOT_VERIFIED',
        });
      }

      const token = await createSession(user.id);
      res.json({ token, user: publicUser(user) });
    } catch (error) {
      res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.post('/supabase', authLimiter, async (req, res) => {
    try {
      const { accessToken, role } = req.body;
      if (!accessToken) return res.status(400).json({ message: 'Supabase session is required.' });
      if (role !== undefined && !['customer', 'artisan'].includes(role)) {
        return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid account type.' });
      }
      if (role !== undefined && req.body.acceptedTerms !== true) {
        return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'You must accept the Terms and Conditions to register.' });
      }

      let identity;
      try {
        identity = await getSupabaseUser(accessToken);
      } catch (supabaseError) {
        console.error('Supabase token verification failed:', supabaseError.message);
        return res.status(401).json({ message: 'Google sign-in token is invalid or expired. Please try signing in again.' });
      }

      if (!identity) {
        return res.status(503).json({ message: 'Google sign-in is not configured on this server. Contact support.' });
      }
      const identityError = googleSignInError(identity);
      if (identityError) return res.status(401).json({ message: identityError });

      const email = normalizeEmail(identity.email);
      const name = googleDisplayName(identity, email);
      let user = await findGoogleUser(pool, identity.id, email);

      if (!user && !role) {
        return res.json({ setupRequired: true, identity: { email, name } });
      }

      if (!user) {
        try {
          user = (await pool.query(
            `INSERT INTO users (
              name, email, password_hash, password_salt, role, google_sub,
              email_verified, phone_verified, accepted_terms, accepted_terms_at, accepted_terms_version
            ) VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE, TRUE, NOW(), $7)
            RETURNING ${AUTH_USER_COLUMNS}`,
            [name, email, OAUTH_PASSWORD.hash, OAUTH_PASSWORD.salt, role, identity.id, '2026-11-24'],
          )).rows[0];
        } catch (error) {
          if (error.code !== '23505') throw error;
          user = await findGoogleUser(pool, identity.id, email);
          if (!user) throw error;
        }
      }

      if (user.google_sub && user.google_sub !== identity.id) {
        return res.status(409).json({ message: 'This email is already linked to a different Google account. Sign in with that Google account, or use your password.' });
      }

      if (user.google_sub !== identity.id || !user.email_verified) {
        try {
          const linked = (await pool.query(
            `UPDATE users
             SET google_sub = $1, email_verified = TRUE
             WHERE id = $2 AND (google_sub IS NULL OR google_sub = $1)
             RETURNING ${AUTH_USER_COLUMNS}`,
            [identity.id, user.id],
          )).rows[0];
          if (!linked) {
            return res.status(409).json({ message: 'This Google account is already linked to another profile.' });
          }
          user = linked;
        } catch (error) {
          if (error.code !== '23505') throw error;
          return res.status(409).json({ message: 'This Google account is already linked to another profile.' });
        }
      }

      const gate = accountGate(user);
      if (gate) return sendAccountGate(res, gate);

      const token = await createSession(user.id);
      res.json({ token, user: publicUser(user) });
    } catch (error) {
      console.error('Google sign-in error:', error.message);
      if (!res.headersSent) res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.post('/logout', async (req, res) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      try {
        await pool.query('DELETE FROM sessions WHERE token = $1', [header.slice(7)]);
      } catch (error) {
        console.error(`Logout failed: ${error.message}`);
      }
    }
    res.json({ ok: true });
  });

  router.post('/complaints', complaintLimiter, async (req, res) => {
    try {
      const { orderId, type, description } = req.body;
      const descriptionText = typeof description === 'string' ? description.trim() : '';
      const parsedOrderId = Number(orderId);
      if (!Number.isInteger(parsedOrderId) || parsedOrderId <= 0 || !['customer', 'artisan'].includes(type) || descriptionText.length < 10 || descriptionText.length > 4000) {
        return res.status(400).json({ message: 'Enter a valid order and describe the problem in 10 to 4,000 characters.' });
      }

      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) return res.status(401).json({ message: 'Please log in.' });
      const userResult = await pool.query(
        `SELECT u.id, u.role, u.email, u.name
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = $1 AND s.expires_at > NOW() AND u.suspended = FALSE AND u.deletion_requested_at IS NULL
         LIMIT 1`,
        [authHeader.slice(7)],
      );
      const user = userResult.rows[0];
      if (!user) return res.status(401).json({ message: 'Your session has expired.' });
      if (user.role !== type) return res.status(400).json({ message: 'Complaint type must match your account.' });

      const order = (await pool.query(
        `SELECT o.id
         FROM orders o
         JOIN artisans a ON a.id = o.artisan_id
         WHERE o.id = $1 AND (o.customer_id = $2 OR a.user_id = $2)
         LIMIT 1`,
        [parsedOrderId, user.id],
      )).rows[0];
      if (!order) return res.status(404).json({ message: 'Order not found.' });

      const adminEmail = process.env.ADMIN_EMAIL || 'admin@skillconnect-labs.com';
      if (!mailer) return res.status(503).json({ message: 'Email not configured. Add BREVO_API_KEY and BREVO_SENDER_EMAIL.' });

      res.json({ message: 'Complaint submitted successfully. An administrator will review it.' });

      queueEmail(() => mailer.sendMail({
        to: adminEmail,
        subject: `SkillConnect-LABS Complaint - ${type === 'customer' ? 'Customer' : 'Artisan'} - Order ${parsedOrderId}`,
        text: `Complaint Submission\n====================\nType: ${type}\nOrder ID: ${parsedOrderId}\nSubmitted by: ${user.name} <${user.email}> (user ${user.id})\nDescription: ${descriptionText}\nSubmitted at: ${new Date().toISOString()}\n`,
      }));
    } catch (error) {
      console.error('Complaint submission error:', error);
      if (!res.headersSent) res.status(500).json({ message: 'Failed to submit complaint. Please try again.' });
    }
  });

  return router;
}

function accountGate(user) {
  if (user.deletion_requested_at) {
    return {
      status: 403,
      code: 'ACCOUNT_PENDING_DELETION',
      message: 'This account is scheduled for deletion and can no longer be used.',
    };
  }
  if (user.suspended) {
    const reason = user.suspension_reason ? ` Reason: ${user.suspension_reason}` : '';
    return {
      status: 403,
      code: 'ACCOUNT_SUSPENDED',
      message: `This account is suspended.${reason} Contact support if you believe this is a mistake.`,
      suspensionReason: user.suspension_reason || null,
    };
  }
  return null;
}

function sendAccountGate(res, gate) {
  return res.status(gate.status).json({
    code: gate.code,
    message: gate.message,
    suspensionReason: gate.suspensionReason || null,
  });
}

function otpMatches(stored, provided) {
  const left = Buffer.from(String(stored || ''));
  const right = Buffer.from(String(provided || ''));
  return left.length === right.length && left.length === 6 && crypto.timingSafeEqual(left, right);
}

async function findGoogleUser(pool, googleSub, email) {
  return (await pool.query(
    `SELECT ${AUTH_USER_COLUMNS} FROM users WHERE google_sub = $1 OR email = $2 ORDER BY (google_sub = $1) DESC LIMIT 1`,
    [googleSub, email],
  )).rows[0];
}

function verificationResultPage(success) {
  const heading = success ? 'Email verified' : 'Verification link invalid or expired';
  const message = success
    ? 'Your email is verified. You can now sign in to SkillConnect-LABS.'
    : 'This verification link is invalid or has expired. Request a fresh link from the sign-in page.';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} · SkillConnect-LABS</title><body style="margin:0;background:#F7F4EE;color:#1E2421;font:16px Inter,Arial,sans-serif"><main style="max-width:520px;margin:12vh auto;padding:32px;background:white;border:1px solid #E4DFD3;border-radius:12px"><h1 style="color:#1F5C46">${heading}</h1><p>${message}</p><a style="display:inline-block;margin-top:12px;padding:12px 18px;border-radius:8px;background:#1F5C46;color:white;text-decoration:none" href="${process.env.CLIENT_URL || 'http://localhost:5173'}">Return to SkillConnect-LABS</a></main></body></html>`;
}
