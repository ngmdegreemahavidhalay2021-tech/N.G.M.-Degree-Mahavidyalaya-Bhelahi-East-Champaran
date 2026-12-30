import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  createSessionToken,
  verifySessionToken,
} from './auth.ts';
import {
  getBootstrapStatusServer,
  completeAdminSetupServer,
  getAdminByLoginServer,
  updateAdminPasswordServer,
  getAdminByIdServer,
  updateAdminProfileServer,
  updateAdminUsernameServer,
  unlockPracticalFormMarksServer,
  saveRecoveryCodeServer,
  getRecoveryCodeServer,
  incrementRecoveryFailedAttemptServer,
  clearRecoveryCodeServer,
  saveAdminSessionServer,
  getAdminSessionServer,
  deleteAdminSessionServer,
} from './firestoreServer.ts';
import {
  getDatabaseUsageMetricsServer,
  getSessionDeletionPreviewServer,
  exportSessionBackupServer,
  executePermanentDeleteServer,
  getDeletionAuditLogsServer,
} from './databaseManagementServer.ts';
import {
  listPracticalMarksFmConfigsServer,
  createPracticalMarksFmConfigServer,
  updatePracticalMarksFmConfigServer,
  deletePracticalMarksFmConfigServer,
} from './practicalMarksFmServer.ts';
import {
  listMasterSubjectsServer,
  upsertMasterSubjectServer,
  deleteMasterSubjectServer,
  listNepEligibilityRulesServer,
  upsertNepEligibilityRuleServer,
  bulkUpsertNepEligibilityRulesServer,
  deleteNepEligibilityRuleServer,
  listMajorInchargesServer,
  upsertMajorInchargeServer,
  listNepStudentEnrollmentsServer,
  upsertNepStudentEnrollmentsBatchServer,
  deleteNepStudentEnrollmentServer,
  listSubjectUpdateFormsServer,
  createOrUpdateSubjectUpdateFormServer,
  deleteSubjectUpdateFormServer,
  getSubjectUpdatePortalPayloadByTokenServer,
  saveSubjectUpdateSelectionsServer,
  unlockSubjectUpdateFormServer,
  listCiaFormsServer,
  createOrUpdateCiaFormServer,
  getCiaPortalPayloadByTokenServer,
  getCiaFormDetailsForAdminServer,
  saveCiaMarksServer,
  unlockCiaFormServer,
  listAllCiaMarksForReportsServer,
  getNepAndCiaSummaryServer,
} from './nepAndCiaServer.ts';

export const apiRouter = express.Router();

apiRouter.use(express.json({ limit: '15mb' }));

// Pre-middleware to guarantee response helpers exist in all environments (Vite connect middleware / Vercel serverless)
apiRouter.use((_req: any, res: any, next: any) => {
  if (!res.status) {
    res.status = function (code: number) {
      res.statusCode = code;
      return res;
    };
  }
  if (!res.json) {
    res.json = function (data: any) {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json');
      }
      res.end(JSON.stringify(data));
      return res;
    };
  }
  next();
});

// Helper: audit log recorder
function logAudit(action: string, performedBy: string, details: string) {
  const logEntry = {
    id: `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    action,
    performedBy,
    details,
    timestamp: new Date().toISOString(),
  };
  console.log('[AUDIT LOG]', JSON.stringify(logEntry));
  return logEntry;
}

// Password recovery codes are persisted hashed in Firestore via firestoreServer.ts

/**
 * GET /api/bootstrap/status
 * Queries Firebase Firestore directly for permanent bootstrap initialization record.
 */
apiRouter.get(['/bootstrap/status', '/api/bootstrap/status'], async (_req: Request, res: Response) => {
  try {
    const status = await getBootstrapStatusServer();
    res.json({
      isBootstrapped: status.isBootstrapped,
      institutionName: status.institutionName || 'NGM Degree Mahavidyalaya',
      adminUsername: status.adminUsername || null,
      bootstrappedAt: status.bootstrappedAt || null,
    });
  } catch (err: any) {
    console.error('Error fetching bootstrap status:', err);
    res.status(500).json({
      error: 'Unable to verify system status',
      message: 'Service temporarily unavailable. Please try again.',
    });
  }
});

/**
 * POST /api/bootstrap/login
 * Validates initial temporary ADMIN / 123 credentials during initial setup ONLY.
 * Once system is initialized in Firestore, this route is PERMANENTLY DISABLED.
 */
apiRouter.post(['/bootstrap/login', '/api/bootstrap/login'], async (req: Request, res: Response): Promise<any> => {
  try {
    const status = await getBootstrapStatusServer();

    if (status.isBootstrapped) {
      return res.status(403).json({
        error: 'Bootstrap already completed',
        message: 'Initial ADMIN / 123 credentials are permanently disabled. Please log in with your configured Admin credentials.',
      });
    }

    const { username, password } = req.body || {};
    const initialUsername = (process.env.ADMIN_BOOTSTRAP_INITIAL_USERNAME || 'ADMIN').trim().toUpperCase();
    const initialPassword = process.env.ADMIN_BOOTSTRAP_INITIAL_PASSWORD || '123';

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const inputUser = String(username).trim().toUpperCase();
    const inputPass = String(password);

    if (inputUser === initialUsername && inputPass === initialPassword) {
      // Generate short-lived setup token (30 minutes)
      const setupToken = createSessionToken(
        {
          type: 'initial_bootstrap',
          allowedAction: 'COMPLETE_ADMIN_SETUP',
        },
        1800
      );

      logAudit('INITIAL_BOOTSTRAP_AUTHENTICATED', 'TEMP_ADMIN', 'Temporary ADMIN logged in for initial setup.');

      return res.json({
        success: true,
        requireSetup: true,
        setupToken,
        message: 'Initial administrator credentials verified. Please configure permanent administrator identity.',
      });
    }

    return res.status(401).json({
      error: 'Invalid initial credentials',
      message: 'The initial credentials provided are incorrect. During setup, use Username: ADMIN and Password: 123.',
    });
  } catch (err: any) {
    console.error('Error in bootstrap login:', err);
    return res.status(500).json({ error: 'Server error during authentication', message: err.message });
  }
});

/**
 * POST /api/bootstrap/complete-setup
 * Atomically creates permanent Admin account in Firestore and permanently disables initial ADMIN / 123.
 */
apiRouter.post(['/bootstrap/complete-setup', '/api/bootstrap/complete-setup'], async (req: Request, res: Response): Promise<any> => {
  try {
    const currentStatus = await getBootstrapStatusServer();

    if (currentStatus.isBootstrapped) {
      return res.status(403).json({
        error: 'Bootstrap already completed',
        message: 'System is already initialized. Public registration or re-bootstrap is strictly forbidden.',
      });
    }

    const {
      setupToken,
      newUsername,
      newPassword,
      confirmPassword,
      recoveryEmail,
      institutionName,
      adminFullName,
    } = req.body || {};

    // Validate setup token
    const decodedToken = verifySessionToken(setupToken);
    if (!decodedToken || decodedToken.type !== 'initial_bootstrap') {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Valid bootstrap setup authorization token is required.',
      });
    }

    // Validate new username
    if (!newUsername || typeof newUsername !== 'string' || newUsername.trim().length < 4) {
      return res.status(400).json({
        error: 'Invalid username',
        message: 'New Admin username must be at least 4 characters long and contain only alphanumeric characters.',
      });
    }

    const cleanUsername = newUsername.trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
      return res.status(400).json({
        error: 'Invalid username format',
        message: 'Username can only contain letters, numbers, underscores, and hyphens.',
      });
    }

    // Prevent retaining the default credentials
    if (cleanUsername.toUpperCase() === 'ADMIN' && newPassword === '123') {
      return res.status(400).json({
        error: 'Invalid configuration',
        message: 'You cannot retain the temporary credentials. Please choose a personalized username and strong password.',
      });
    }

    // Validate password match
    if (!newPassword || newPassword !== confirmPassword) {
      return res.status(400).json({
        error: 'Password mismatch',
        message: 'New password and confirmation password do not match.',
      });
    }

    // Validate strong password
    const strengthCheck = validatePasswordStrength(newPassword);
    if (!strengthCheck.valid) {
      return res.status(400).json({
        error: 'Weak password',
        message: strengthCheck.message,
      });
    }

    // Validate recovery email
    if (!recoveryEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recoveryEmail)) {
      return res.status(400).json({
        error: 'Invalid recovery email',
        message: 'A valid email address is required for secure account recovery.',
      });
    }

    // Hash password securely
    const passwordHash = hashPassword(newPassword);

    // Atomically persist in Firestore
    const { admin, status: newStatus } = await completeAdminSetupServer({
      username: cleanUsername,
      email: recoveryEmail,
      fullName: adminFullName || cleanUsername,
      passwordHash,
      institutionName: institutionName ? institutionName.trim() : 'NGM Degree Mahavidyalaya',
    });

    logAudit(
      'ADMIN_BOOTSTRAP_COMPLETED',
      cleanUsername,
      `Permanent admin account initialized for ${cleanUsername} (${recoveryEmail}). Initial ADMIN/123 credentials permanently retired in Firestore.`
    );

    // Generate permanent session token (24 hours)
    const setupSessionPayload = {
      uid: admin.uid,
      username: admin.username,
      email: admin.email,
      role: 'admin' as const,
      fullName: admin.fullName,
      tokenVersion: admin.tokenVersion ?? 1,
    };
    const permanentSessionToken = createSessionToken(setupSessionPayload);
    await saveAdminSessionServer(permanentSessionToken, setupSessionPayload).catch((err) => {
      console.warn('[AUTH] Failed to persist setup session in Firestore:', (err as Error).message);
    });

    res.setHeader('Cache-Control', 'no-store');
    setAdminSessionCookie(req, res, permanentSessionToken);

    return res.json({
      success: true,
      message: 'Permanent Administrator account established successfully in Firestore. Initial bootstrap credentials have been permanently disabled.',
      token: permanentSessionToken,
      admin: {
        uid: admin.uid,
        username: admin.username,
        email: admin.email,
        fullName: admin.fullName || cleanUsername,
        role: 'admin',
        institutionName: newStatus.institutionName,
      },
    });
  } catch (err: any) {
    console.error('Error completing admin setup:', err);
    return res.status(500).json({
      error: 'Failed to complete administrator setup',
      message: err.message || 'Database write error',
    });
  }
});

/**
 * POST /api/auth/login
 * Unified login endpoint.
 * Handles both initial setup redirect (if ADMIN/123) and permanent Admin authentication.
 */
apiRouter.post('/api/auth/login', (req: Request, res: Response): any => {
  return handleLogin(req, res);
});
apiRouter.post('/auth/login', (req: Request, res: Response): any => {
  return handleLogin(req, res);
});

async function handleLogin(req: Request, res: Response): Promise<any> {
  try {
    const status = await getBootstrapStatusServer();
    const { username, password } = req.body || {};

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const inputUser = String(username).trim();
    const inputPass = String(password);

    // Case 1: System is NOT yet bootstrapped
    if (!status.isBootstrapped) {
      const initialUsername = (process.env.ADMIN_BOOTSTRAP_INITIAL_USERNAME || 'ADMIN').trim().toUpperCase();
      const initialPassword = process.env.ADMIN_BOOTSTRAP_INITIAL_PASSWORD || '123';

      if (inputUser.toUpperCase() === initialUsername && inputPass === initialPassword) {
        const setupToken = createSessionToken(
          {
            type: 'initial_bootstrap',
            allowedAction: 'COMPLETE_ADMIN_SETUP',
          },
          1800
        );

        return res.json({
          success: true,
          requireSetup: true,
          setupToken,
          message: 'Initial administrator detected. Please complete mandatory First-Time Admin Setup.',
        });
      }

      return res.status(401).json({
        error: 'Invalid credentials',
        message: 'System requires initial setup. Please enter Username: ADMIN and Password: 123.',
      });
    }

    // Case 2: System IS bootstrapped -> Verify permanent admin credentials
    if (inputUser.toUpperCase() === 'ADMIN' && inputPass === '123') {
      return res.status(403).json({
        error: 'Invalid credentials',
        message: 'Please log in with your configured administrator username and password.',
      });
    }

    // Lookup admin in Firestore
    const admin = await getAdminByLoginServer(inputUser);

    if (admin && admin.passwordHash) {
      const isPasswordValid = verifyPassword(inputPass, admin.passwordHash);
      if (isPasswordValid) {
        const loginSessionPayload = {
          uid: admin.uid,
          username: admin.username,
          email: admin.email,
          role: 'admin' as const,
          fullName: admin.fullName || admin.username,
          tokenVersion: admin.tokenVersion ?? 1,
        };
        const token = createSessionToken(loginSessionPayload);
        await saveAdminSessionServer(token, loginSessionPayload).catch((err) => {
          console.warn('[AUTH] Failed to persist login session in Firestore:', (err as Error).message);
        });

        res.setHeader('Cache-Control', 'no-store');
        setAdminSessionCookie(req, res, token);

        logAudit('ADMIN_LOGIN_SUCCESS', admin.username, 'Administrator logged in successfully.');

        return res.json({
          success: true,
          token,
          admin: {
            uid: admin.uid,
            username: admin.username,
            email: admin.email,
            role: 'admin',
            fullName: admin.fullName || admin.username,
            institutionName: admin.institutionName || status.institutionName,
          },
        });
      }
    }

    logAudit('ADMIN_LOGIN_FAILED', inputUser, 'Failed login attempt with invalid credentials.');
    return res.status(401).json({
      error: 'Invalid credentials',
      message: 'Incorrect username or password. Please verify your administrator credentials.',
    });
  } catch (err: any) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Server error during login', message: err.message });
  }
}

/**
 * POST /api/auth/verify-session
 * Validates active admin session token against server and Firestore.
 */
apiRouter.post(['/auth/verify-session', '/api/auth/verify-session'], async (req: Request, res: Response): Promise<any> => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractAdminToken(req);

    if (!token) {
      return res.status(401).json({ valid: false, message: 'No session token provided.' });
    }

    const payload = await verifyTokenAcrossInstances(token);
    if (!payload || payload.role !== 'admin') {
      return res.status(401).json({ valid: false, message: 'Invalid or expired session token.' });
    }

    const status = await getBootstrapStatusServer();
    const admin = (await getAdminByIdServer(payload.uid)) || (await getAdminByLoginServer(payload.username || payload.uid));

    if (!admin || admin.role !== 'admin') {
      return res.status(401).json({ valid: false, message: 'Administrator account no longer exists or is inactive.' });
    }

    if (isTokenInvalidatedByPasswordChange(payload, admin)) {
      return res.status(401).json({ valid: false, message: 'Session invalidated after password change. Please log in again.' });
    }

    setAdminSessionCookie(req, res, token);

    return res.json({
      valid: true,
      token,
      admin: {
        uid: admin.uid,
        username: admin.username,
        email: admin.email,
        role: 'admin',
        fullName: admin.fullName || admin.username,
        institutionName: status.institutionName,
      },
    });
  } catch (err: any) {
    console.error('Session verification error:', err);
    return res.status(401).json({ valid: false, message: 'Verification error' });
  }
});

/**
 * POST /api/auth/logout
 * Explicit logout endpoint.
 */
apiRouter.post(['/auth/logout', '/api/auth/logout'], async (req: Request, res: Response) => {
  const token = extractAdminToken(req);
  if (token) {
    await deleteAdminSessionServer(token);
  }
  clearAdminSessionCookie(req, res);
  logAudit('ADMIN_LOGOUT', 'ADMIN', 'Admin signed out.');
  res.json({ success: true, message: 'Administrator session ended successfully.' });
});

/**
 * POST /api/auth/request-recovery
 * Initiates verified password recovery process against registered Firestore admin record.
 */
apiRouter.post(['/auth/request-recovery', '/api/auth/request-recovery'], async (req: Request, res: Response): Promise<any> => {
  try {
    const status = await getBootstrapStatusServer();

    if (!status.isBootstrapped) {
      return res.status(400).json({
        error: 'System not yet bootstrapped',
        message: 'System has not completed initial setup. Use temporary ADMIN / 123 credentials to perform initial setup.',
      });
    }

    const { username, recoveryEmail } = req.body || {};
    if (!username || !recoveryEmail) {
      return res.status(400).json({ error: 'Username and registered recovery email are required.' });
    }

    const admin = await getAdminByLoginServer(username);
    if (!admin || admin.email.toLowerCase() !== String(recoveryEmail).trim().toLowerCase()) {
      return res.status(404).json({
        error: 'Admin not found',
        message: 'The username and recovery email combination does not match our administrator records.',
      });
    }

    // Generate 6-digit secure numeric verification code & persist SHA-256 hash in Firestore
    const recoveryCode = String(crypto.randomInt(100000, 999999));
    const codeHash = crypto.createHash('sha256').update(`${admin.uid}:${recoveryCode}`).digest('hex');
    await saveRecoveryCodeServer(admin.uid, codeHash, Date.now() + 15 * 60 * 1000);

    if (process.env.NODE_ENV !== 'production') {
      console.log(`[DEV RECOVERY DISPATCH] Admin ${admin.username} (${recoveryEmail}) verification code generated.`);
    }

    logAudit(
      'ADMIN_RECOVERY_REQUESTED',
      admin.username,
      `Password reset verification code generated for ${recoveryEmail}.`
    );

    return res.json({
      success: true,
      message: `A secure 6-digit verification code has been generated for ${recoveryEmail}. Contact your system administrator or email dispatch logs to retrieve the code.`,
    });
  } catch (err: any) {
    console.error('Recovery request error:', err);
    return res.status(500).json({ error: 'Recovery request failed', message: err.message });
  }
});

/**
 * POST /api/auth/reset-password
 * Verifies recovery code against Firestore hash and updates admin password in Firestore.
 */
apiRouter.post(['/auth/reset-password', '/api/auth/reset-password'], async (req: Request, res: Response): Promise<any> => {
  try {
    const status = await getBootstrapStatusServer();

    if (!status.isBootstrapped) {
      return res.status(400).json({ error: 'System not yet bootstrapped.' });
    }

    const { username, recoveryEmail, recoveryCode, newPassword, confirmPassword } = req.body || {};

    const admin = await getAdminByLoginServer(username);
    if (!admin || admin.email.toLowerCase() !== String(recoveryEmail).trim().toLowerCase()) {
      return res.status(404).json({ error: 'Administrator record not found.' });
    }

    const storedCode = await getRecoveryCodeServer(admin.uid);
    if (!storedCode || storedCode.used || !storedCode.codeHash || Date.now() > storedCode.expiresAtMs || storedCode.failedAttempts >= 5) {
      return res.status(400).json({ error: 'Verification code has expired or is invalid. Please request a new recovery code.' });
    }

    const submittedHash = crypto
      .createHash('sha256')
      .update(`${admin.uid}:${String(recoveryCode || '').trim()}`)
      .digest('hex');

    if (
      submittedHash.length !== storedCode.codeHash.length ||
      !crypto.timingSafeEqual(Buffer.from(submittedHash), Buffer.from(storedCode.codeHash))
    ) {
      const attempts = await incrementRecoveryFailedAttemptServer(admin.uid, 5);
      if (attempts >= 5) {
        logAudit('ADMIN_RECOVERY_LOCKED', admin.username, 'Recovery verification code locked after 5 failed attempts.');
        return res.status(429).json({
          error: 'Too many invalid verification attempts. Please request a new recovery code.',
        });
      }
      return res.status(401).json({
        error: `Invalid verification code. ${5 - attempts} attempt(s) remaining before code expiration.`,
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New passwords do not match.' });
    }

    const strengthCheck = validatePasswordStrength(newPassword);
    if (!strengthCheck.valid) {
      return res.status(400).json({ error: strengthCheck.message });
    }

    // Update password in Firestore and invalidate recovery code
    const newHash = hashPassword(newPassword);
    await updateAdminPasswordServer(admin.uid, newHash);
    await clearRecoveryCodeServer(admin.uid);

    logAudit('ADMIN_PASSWORD_RESET', admin.username, 'Administrator password successfully recovered and updated in Firestore.');

    return res.json({
      success: true,
      message: 'Administrator password reset successfully. You may now log in with your new password.',
    });
  } catch (err: any) {
    console.error('Password reset error:', err);
    return res.status(500).json({ error: 'Password reset failed', message: err.message });
  }
});

function isTokenInvalidatedByPasswordChange(
  payload: any,
  admin: { passwordUpdatedAt?: string; tokenVersion?: number } | null
): boolean {
  if (!admin) return true;
  if (typeof admin.tokenVersion === 'number') {
    if (payload?.tokenVersion !== admin.tokenVersion) {
      return true;
    }
  }
  if (admin.passwordUpdatedAt) {
    const pwUpdatedMs = Date.parse(admin.passwordUpdatedAt);
    if (!Number.isNaN(pwUpdatedMs)) {
      if (typeof payload?.iatMs === 'number') {
        if (payload.iatMs < pwUpdatedMs) return true;
      } else if (!payload?.iat || payload.iat * 1000 < pwUpdatedMs) {
        return true;
      }
    }
  }
  return false;
}

const ADMIN_SESSION_COOKIE = 'ngm_admin_session';

function normalizeRawToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  return trimmed;
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfProto === 'https') return true;
  if (xfProto === 'http') return false;
  return Boolean(req.secure);
}

function appendSetCookie(res: Response, cookieValue: string): void {
  const existing = res.getHeader?.('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieValue);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

function setAdminSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'Max-Age=86400',
    ...(secure ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
  ];
  appendSetCookie(res, attrs.join('; '));
}

function clearAdminSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${ADMIN_SESSION_COOKIE}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    ...(secure ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
  ];
  appendSetCookie(res, attrs.join('; '));
}

function extractAdminToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
      const tok = normalizeRawToken(match[1]);
      if (tok) return tok;
    }
  }

  const customHeader = req.headers['x-admin-session'];
  const headerToken = normalizeRawToken(Array.isArray(customHeader) ? customHeader[0] : customHeader);
  if (headerToken) return headerToken;

  const cookies = parseCookieHeader(typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined);
  const cookieToken = normalizeRawToken(cookies[ADMIN_SESSION_COOKIE]);
  if (cookieToken) return cookieToken;

  const bodyToken = req.body && typeof req.body === 'object' ? normalizeRawToken(req.body.token) : null;
  if (bodyToken) return bodyToken;

  return null;
}

async function verifyTokenAcrossInstances(token: string) {
  const jwtPayload = verifySessionToken(token);
  if (jwtPayload && jwtPayload.role === 'admin') {
    return jwtPayload;
  }
  // Multi-instance serverless fallback (e.g. Vercel without JWT_SECRET set):
  // verify against SHA-256 hashed server-issued session record in Firestore.
  const storedSession = await getAdminSessionServer(token);
  if (storedSession && storedSession.role === 'admin') {
    return storedSession;
  }
  return null;
}

/**
 * Helper: extract verified admin session payload from request
 */
async function extractAdminSession(req: Request) {
  const token = extractAdminToken(req);
  if (!token) {
    console.warn(`[AUTH] Missing admin token for ${req.method} ${req.originalUrl || req.url}`);
    return null;
  }
  const payload = await verifyTokenAcrossInstances(token);
  if (!payload || payload.role !== 'admin') {
    console.warn(`[AUTH] Invalid/expired admin token for ${req.method} ${req.originalUrl || req.url}`);
    return null;
  }
  return payload;
}

/**
 * GET /api/admin/profile
 * Retrieves active admin's profile directly from Firestore
 */
apiRouter.get(['/admin/profile', '/api/admin/profile'], async (req: Request, res: Response): Promise<any> => {
  try {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return;

    return res.json({
      success: true,
      profile: {
        uid: admin.uid,
        username: admin.username,
        email: admin.email,
        fullName: admin.fullName || admin.username,
        phone: admin.phone || '',
        designation: admin.designation || 'Principal / Controller of Examinations',
        photoUrl: admin.photoUrl || '',
        role: admin.role,
        institutionName: admin.institutionName || 'NGM Degree Mahavidyalaya',
        createdAt: admin.createdAt,
        updatedAt: admin.updatedAt,
      },
    });
  } catch (err: any) {
    console.error('Fetch admin profile error:', err);
    return res.status(500).json({ error: 'Failed to retrieve profile', message: err.message });
  }
});

/**
 * PUT /api/admin/profile
 * Updates administrator profile in Firestore
 */
apiRouter.put(['/admin/profile', '/api/admin/profile'], async (req: Request, res: Response): Promise<any> => {
  try {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return;

    const { fullName, email, phone, designation, photoUrl, institutionName } = req.body || {};

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    const updated = await updateAdminProfileServer(admin.uid, {
      fullName,
      email,
      phone,
      designation,
      photoUrl,
      institutionName,
    });

    logAudit('ADMIN_PROFILE_UPDATED', admin.username, `Admin profile details updated by ${admin.username}.`);

    return res.json({
      success: true,
      message: 'Administrator profile updated successfully.',
      profile: {
        uid: updated.uid,
        username: updated.username,
        email: updated.email,
        fullName: updated.fullName,
        phone: updated.phone || '',
        designation: updated.designation || '',
        photoUrl: updated.photoUrl || '',
        role: updated.role,
        institutionName: updated.institutionName,
        updatedAt: updated.updatedAt,
      },
    });
  } catch (err: any) {
    console.error('Update admin profile error:', err);
    return res.status(500).json({ error: 'Failed to update profile', message: err.message });
  }
});

/**
 * POST /api/admin/change-username
 * Validates uniqueness and updates Administrator User ID (username)
 */
apiRouter.post(['/admin/change-username', '/api/admin/change-username'], async (req: Request, res: Response): Promise<any> => {
  try {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return;

    const { newUsername } = req.body || {};
    if (!newUsername || typeof newUsername !== 'string') {
      return res.status(400).json({ error: 'New User ID is required.' });
    }

    const clean = newUsername.trim();
    if (clean.length < 3) {
      return res.status(400).json({ error: 'User ID must be at least 3 characters long.' });
    }

    if (!/^[a-zA-Z0-9_\-\.]+$/.test(clean)) {
      return res.status(400).json({ error: 'User ID may only contain letters, numbers, hyphens, and underscores.' });
    }

    if (clean.toUpperCase() === 'ADMIN') {
      return res.status(400).json({ error: 'User ID "ADMIN" is reserved.' });
    }

    const updated = await updateAdminUsernameServer(admin.uid, clean);

    const updatedSessionPayload = {
      uid: updated.uid,
      username: updated.username,
      email: updated.email,
      role: 'admin' as const,
      fullName: updated.fullName || updated.username,
      tokenVersion: updated.tokenVersion ?? admin.tokenVersion ?? 1,
    };
    const newToken = createSessionToken(updatedSessionPayload);
    await saveAdminSessionServer(newToken, updatedSessionPayload).catch((err) => {
      console.warn('[AUTH] Failed to persist rotated username session:', (err as Error).message);
    });

    setAdminSessionCookie(req, res, newToken);

    logAudit('ADMIN_USERNAME_UPDATED', clean, `Administrator User ID changed from "${admin.username}" to "${clean}".`);

    return res.json({
      success: true,
      message: `User ID updated successfully to "${clean}".`,
      newToken,
      profile: {
        uid: updated.uid,
        username: updated.username,
        email: updated.email,
        fullName: updated.fullName,
        phone: updated.phone || '',
        designation: updated.designation || '',
        photoUrl: updated.photoUrl || '',
        role: updated.role,
        institutionName: updated.institutionName,
        updatedAt: updated.updatedAt,
      },
    });
  } catch (err: any) {
    console.error('Change username error:', err);
    return res.status(400).json({ error: err.message || 'Failed to update User ID' });
  }
});

/**
 * POST /api/admin/change-password
 * Verifies current password and updates to new password in Firestore
 */
apiRouter.post(['/admin/change-password', '/api/admin/change-password'], async (req: Request, res: Response): Promise<any> => {
  try {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return;

    const { currentPassword, newPassword, confirmPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required.' });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New password and confirm password do not match.' });
    }

    const isValidCurrent = verifyPassword(currentPassword, admin.passwordHash);
    if (!isValidCurrent) {
      return res.status(401).json({ error: 'Incorrect current password. Please enter your existing password.' });
    }

    const strengthCheck = validatePasswordStrength(newPassword);
    if (!strengthCheck.valid) {
      return res.status(400).json({ error: strengthCheck.message });
    }

    const newHash = hashPassword(newPassword);
    const { tokenVersion } = await updateAdminPasswordServer(admin.uid, newHash);

    const pwSessionPayload = {
      uid: admin.uid,
      username: admin.username,
      email: admin.email,
      role: 'admin' as const,
      fullName: admin.fullName || admin.username,
      tokenVersion,
    };
    const newToken = createSessionToken(pwSessionPayload);
    await saveAdminSessionServer(newToken, pwSessionPayload).catch((err) => {
      console.warn('[AUTH] Failed to persist rotated password session:', (err as Error).message);
    });

    setAdminSessionCookie(req, res, newToken);

    logAudit('ADMIN_PASSWORD_CHANGED', admin.username, `Administrator password changed successfully by ${admin.username}.`);

    return res.json({
      success: true,
      message: 'Password changed successfully.',
      newToken,
    });
  } catch (err: any) {
    console.error('Change password error:', err);
    return res.status(500).json({ error: 'Failed to change password', message: err.message });
  }
});

/**
 * POST /api/marks/validate
 * Server-side validation for marks entries against examination form limits
 */
apiRouter.post(['/marks/validate', '/api/marks/validate'], (req: Request, res: Response): any => {
  const { maxMarks, minPassingMarks, allowDecimals, records } = req.body || {};

  const numMax = Number(maxMarks);
  const numMin = Number(minPassingMarks);

  if (isNaN(numMax) || numMax <= 0) {
    return res.status(400).json({ valid: false, error: 'Maximum marks must be a positive number.' });
  }

  if (isNaN(numMin) || numMin < 0) {
    return res.status(400).json({ valid: false, error: 'Minimum passing marks cannot be negative.' });
  }

  if (numMin > numMax) {
    return res.status(400).json({
      valid: false,
      error: `Minimum Passing Marks (${numMin}) cannot exceed Maximum Marks (${numMax}).`,
    });
  }

  if (!Array.isArray(records)) {
    return res.status(400).json({ valid: false, error: 'Records must be an array.' });
  }

  const errors: string[] = [];
  const processed = records.map((r: any, idx: number) => {
    const isPresent = r.isPresent ?? true;
    let marksObtained = r.marksObtained;
    let status: 'PASS' | 'FAIL' | 'PENDING' | 'ABSENT' = 'PENDING';

    if (!isPresent) {
      status = 'ABSENT';
      marksObtained = null;
    } else if (marksObtained !== null && marksObtained !== undefined && String(marksObtained).trim() !== '') {
      const valStr = String(marksObtained).trim();
      if (!allowDecimals && valStr.includes('.')) {
        errors.push(`Row ${idx + 1} (${r.rollNumber || 'Candidate'}): Decimal marks are not permitted.`);
      }
      const valNum = Number(valStr);
      if (isNaN(valNum)) {
        errors.push(`Row ${idx + 1} (${r.rollNumber || 'Candidate'}): Invalid numeric mark.`);
      } else if (valNum < 0) {
        errors.push(`Row ${idx + 1} (${r.rollNumber || 'Candidate'}): Marks cannot be negative.`);
      } else if (valNum > numMax) {
        errors.push(`Row ${idx + 1} (${r.rollNumber || 'Candidate'}): Marks (${valNum}) exceed maximum marks (${numMax}).`);
      } else {
        marksObtained = valNum;
        status = valNum >= numMin ? 'PASS' : 'FAIL';
      }
    } else {
      status = 'PENDING';
      marksObtained = null;
    }

    return {
      studentId: r.studentId,
      rollNumber: r.rollNumber,
      marksObtained,
      isPresent,
      status,
    };
  });

  if (errors.length > 0) {
    return res.status(400).json({
      valid: false,
      error: errors[0],
      allErrors: errors,
    });
  }

  return res.json({
    valid: true,
    processed,
    maxMarks: numMax,
    minPassingMarks: numMin,
  });
});

/**
 * POST /api/admin/forms/:formId/unlock-marks
 * Strictly authenticated Administrator endpoint to unlock finally-submitted marks for revision.
 * Preserves existing submitted marks and appends an audit entry to unlockHistory.
 */
apiRouter.post(
  ['/admin/forms/:formId/unlock-marks', '/api/admin/forms/:formId/unlock-marks'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;

      const { formId } = req.params;
      if (!formId || typeof formId !== 'string') {
        return res.status(400).json({ error: 'Invalid practical form ID.' });
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const subjectKey = typeof req.body?.subjectKey === 'string' ? req.body.subjectKey : undefined;
      const subjectId = typeof req.body?.subjectId === 'string' ? req.body.subjectId : undefined;
      const subjectCode = typeof req.body?.subjectCode === 'string' ? req.body.subjectCode : undefined;
      const subjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined;
      const unlockAll = req.body?.unlockAll === true;

      const { form, unlockEntry, unlockScope, targetSubjectName } =
        await unlockPracticalFormMarksServer(formId, {
          uid: admin.uid,
          username: admin.username,
          reason,
          subjectKey,
          subjectId,
          subjectCode,
          subjectName,
          unlockAll,
        });

      logAudit(
        'MARKS_UNLOCKED_BY_ADMIN',
        admin.username,
        unlockScope === 'subject' && targetSubjectName
          ? `Unlocked marks editing for subject "${targetSubjectName}" in form "${form.title || formId}" (${formId}).`
          : `Unlocked marks editing for form "${form.title || formId}" (${formId}).`
      );

      return res.json({
        success: true,
        message:
          unlockScope === 'subject' && targetSubjectName
            ? `Marks unlocked successfully for ${targetSubjectName}.`
            : 'Marks unlocked successfully for editing.',
        form,
        unlockEntry,
        unlockScope,
        targetSubjectName,
      });
    } catch (err: any) {
      const statusCode = err?.message?.includes('not found') ? 404 : 500;
      console.error('Unlock marks error:', err);
      return res.status(statusCode).json({
        error: statusCode === 404 ? 'Form not found' : 'Failed to unlock marks',
        message: err?.message || 'Unexpected error while unlocking marks',
      });
    }
  }
);

/**
 * Shared verified Permanent Admin guard for Database & Storage Management routes
 */
async function requireVerifiedAdmin(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  const session = await extractAdminSession(req);
  if (!session) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Valid Permanent Administrator authentication is required.',
    });
    return null;
  }

  const admin =
    (await getAdminByIdServer(session.uid)) ||
    (await getAdminByLoginServer(session.username));
  if (!admin || admin.role !== 'admin') {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Access restricted strictly to Permanent Administrator accounts.',
    });
    return null;
  }

  if (isTokenInvalidatedByPasswordChange(session, admin)) {
    res.status(401).json({
      error: 'Session invalidated',
      message: 'Session invalidated after password change. Please log in again.',
    });
    return null;
  }

  return admin;
}

/**
 * GET /api/admin/database/usage
 * Returns live Firestore usage metrics, collection breakdown, session summaries, and honest quota/telemetry status.
 */
apiRouter.get(
  ['/admin/database/usage', '/api/admin/database/usage'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;

      const metrics = await getDatabaseUsageMetricsServer();
      return res.json({ success: true, usage: metrics });
    } catch (err: any) {
      console.error('Database usage fetch error:', err);
      return res.status(500).json({
        error: 'Failed to retrieve database usage metrics',
        message: err?.message || 'Unexpected server error',
      });
    }
  }
);

/**
 * GET /api/admin/database/session/:session/preview
 * Returns estimated deletion counts & individual record lists strictly scoped to the selected session.
 */
apiRouter.get(
  ['/admin/database/session/:session/preview', '/api/admin/database/session/:session/preview'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;

      const sessionName = decodeURIComponent(String(req.params.session || '')).trim();
      if (!sessionName) {
        return res.status(400).json({ error: 'Academic session parameter is required.' });
      }

      const preview = await getSessionDeletionPreviewServer(sessionName);
      return res.json({ success: true, preview });
    } catch (err: any) {
      console.error('Session deletion preview error:', err);
      return res.status(500).json({
        error: 'Failed to build session deletion preview',
        message: err?.message || 'Unexpected server error',
      });
    }
  }
);

/**
 * GET /api/admin/database/session/:session/backup
 * Exports an isolated JSON backup snapshot for the selected session and logs the export.
 */
apiRouter.get(
  ['/admin/database/session/:session/backup', '/api/admin/database/session/:session/backup'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;

      const sessionName = decodeURIComponent(String(req.params.session || '')).trim();
      if (!sessionName) {
        return res.status(400).json({ error: 'Academic session parameter is required.' });
      }

      const { backup, auditLogId } = await exportSessionBackupServer(sessionName, {
        uid: admin.uid,
        username: admin.username,
      });

      logAudit(
        'SESSION_BACKUP_EXPORTED',
        admin.username,
        `Exported JSON backup for session ${sessionName} (audit ${auditLogId}).`
      );

      return res.json({ success: true, backup, auditLogId });
    } catch (err: any) {
      console.error('Session backup export error:', err);
      return res.status(500).json({
        error: 'Failed to export session backup',
        message: err?.message || 'Unexpected server error',
      });
    }
  }
);

/**
 * POST /api/admin/database/delete
 * Executes permanent deletion (category, complete_session, or individual record) with strict audit logging.
 */
apiRouter.post(
  ['/admin/database/delete', '/api/admin/database/delete'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;

      const body = req.body || {};
      const mode = body.mode;
      const sessionName = typeof body.session === 'string' ? body.session.trim() : '';

      if (!sessionName) {
        return res.status(400).json({ error: 'Academic Session is required.' });
      }
      if (mode !== 'category' && mode !== 'complete_session' && mode !== 'individual') {
        return res.status(400).json({ error: 'Invalid deletion mode specified.' });
      }

      const result = await executePermanentDeleteServer(
        {
          mode,
          session: sessionName,
          category: body.category,
          confirmSessionText: body.confirmSessionText,
          backupDownloaded: Boolean(body.backupDownloaded),
          targetCollection: body.targetCollection,
          targetId: body.targetId,
        },
        { uid: admin.uid, username: admin.username }
      );

      logAudit(
        'DATABASE_PERMANENT_DELETE',
        admin.username,
        `${result.mode}:${result.category} for ${result.session} (${result.deletedCount} deleted, ${result.revokedCount} revoked).`
      );

      return res.json(result);
    } catch (err: any) {
      const msg = err?.message || 'Permanent deletion failed';
      const statusCode =
        msg.includes('not found') ? 404 : msg.includes('mismatch') || msg.includes('Invalid') || msg.includes('required') ? 400 : 500;
      console.error('Permanent deletion error:', err);
      return res.status(statusCode).json({
        success: false,
        error: msg,
        message: msg,
      });
    }
  }
);

/**
 * GET /api/admin/database/audit-logs
 * Lists immutable database deletion and backup audit logs.
 */
apiRouter.get(
  ['/admin/database/audit-logs', '/api/admin/database/audit-logs'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;

      const logs = await getDeletionAuditLogsServer();
      return res.json({ success: true, logs });
    } catch (err: any) {
      console.error('Deletion audit logs fetch error:', err);
      return res.status(500).json({
        error: 'Failed to retrieve deletion audit logs',
        message: err?.message || 'Unexpected server error',
      });
    }
  }
);

// --- Practical Marks File Generator: Admin Full Marks (FM) Preferences ---

apiRouter.get(
  ['/admin/practical-marks-fm-configs', '/api/admin/practical-marks-fm-configs'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const configs = await listPracticalMarksFmConfigsServer();
      return res.json({ success: true, configs });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'Failed to load Full Marks preferences',
        message: err?.message || 'Failed to load Full Marks preferences',
      });
    }
  }
);

apiRouter.post(
  ['/admin/practical-marks-fm-configs', '/api/admin/practical-marks-fm-configs'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const config = await createPracticalMarksFmConfigServer(req.body || {}, admin.username);
      return res.json({ success: true, config });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save Full Marks preference';
      const statusCode =
        msg.includes('required') || msg.includes('positive') || msg.includes('exceed') ? 400 : 500;
      return res.status(statusCode).json({ error: msg, message: msg });
    }
  }
);

apiRouter.put(
  ['/admin/practical-marks-fm-configs/:id', '/api/admin/practical-marks-fm-configs/:id'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const id = String(req.params.id || '').trim();
      const config = await updatePracticalMarksFmConfigServer(id, req.body || {}, admin.username);
      return res.json({ success: true, config });
    } catch (err: any) {
      const msg = err?.message || 'Failed to update Full Marks preference';
      const statusCode = msg.includes('not found')
        ? 404
        : msg.includes('required') || msg.includes('positive') || msg.includes('exceed')
          ? 400
          : 500;
      return res.status(statusCode).json({ error: msg, message: msg });
    }
  }
);

apiRouter.delete(
  ['/admin/practical-marks-fm-configs/:id', '/api/admin/practical-marks-fm-configs/:id'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const id = String(req.params.id || '').trim();
      await deletePracticalMarksFmConfigServer(id);
      return res.json({ success: true });
    } catch (err: any) {
      const msg = err?.message || 'Failed to delete Full Marks preference';
      const statusCode = msg.includes('not found') ? 404 : 500;
      return res.status(statusCode).json({ error: msg, message: msg });
    }
  }
);

// ==================== NEP SUBJECT MASTER, MAJOR CONFIG, INCHARGES, SUBJECT UPDATE & SEPARATE CIA ====================

apiRouter.get(
  ['/admin/nep/summary', '/api/admin/nep/summary'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const summary = await getNepAndCiaSummaryServer();
      return res.json({ success: true, summary });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load NEP summary' });
    }
  }
);

apiRouter.get(
  ['/admin/nep/master-subjects', '/api/admin/nep/master-subjects'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const subjects = await listMasterSubjectsServer();
      return res.json({ success: true, subjects });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load master subjects' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/master-subjects', '/api/admin/nep/master-subjects'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const subject = await upsertMasterSubjectServer(req.body || {}, admin.username);
      return res.json({ success: true, subject });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save master subject';
      return res.status(msg.includes('Duplicate') || msg.includes('required') ? 400 : 500).json({ error: msg, message: msg });
    }
  }
);

apiRouter.delete(
  ['/admin/nep/master-subjects/:id', '/api/admin/nep/master-subjects/:id'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      await deleteMasterSubjectServer(String(req.params.id || ''), admin.username);
      return res.json({ success: true });
    } catch (err: any) {
      const msg = err?.message || 'Failed to delete master subject';
      return res.status(msg.includes('Cannot permanently delete') ? 409 : msg.includes('not found') ? 404 : 500).json({ error: msg, message: msg });
    }
  }
);

apiRouter.get(
  ['/admin/nep/eligibility-rules', '/api/admin/nep/eligibility-rules'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const rules = await listNepEligibilityRulesServer();
      return res.json({ success: true, rules });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load eligibility rules' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/eligibility-rules', '/api/admin/nep/eligibility-rules'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const rule = await upsertNepEligibilityRuleServer(req.body || {}, admin.username);
      return res.json({ success: true, rule });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save eligibility rule';
      return res.status(400).json({ error: msg, message: msg });
    }
  }
);

apiRouter.post(
  ['/admin/nep/eligibility-rules/bulk', '/api/admin/nep/eligibility-rules/bulk'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const result = await bulkUpsertNepEligibilityRulesServer(req.body || {}, admin.username);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      const msg = err?.message || 'Failed to bulk import eligibility rules';
      return res.status(400).json({ error: msg, message: msg });
    }
  }
);

apiRouter.delete(
  ['/admin/nep/eligibility-rules/:id', '/api/admin/nep/eligibility-rules/:id'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      await deleteNepEligibilityRuleServer(String(req.params.id || ''), admin.username);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to delete eligibility rule' });
    }
  }
);

apiRouter.get(
  ['/admin/nep/major-incharges', '/api/admin/nep/major-incharges'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const incharges = await listMajorInchargesServer();
      return res.json({ success: true, incharges });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load Major Incharges' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/major-incharges', '/api/admin/nep/major-incharges'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const incharge = await upsertMajorInchargeServer(req.body || {}, admin.username);
      return res.json({ success: true, incharge });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to save Major Incharge' });
    }
  }
);

apiRouter.get(
  ['/admin/nep/enrollments', '/api/admin/nep/enrollments'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const rawCodes = typeof req.query.majorSubjectCodes === 'string' ? req.query.majorSubjectCodes : '';
      const majorSubjectCodes = rawCodes
        ? rawCodes.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      const enrollments = await listNepStudentEnrollmentsServer({
        session: typeof req.query.session === 'string' ? req.query.session : undefined,
        semester: typeof req.query.semester === 'string' ? req.query.semester : undefined,
        departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        majorSubjectCode: typeof req.query.majorSubjectCode === 'string' ? req.query.majorSubjectCode : undefined,
        majorSubjectCodes,
      });
      return res.json({ success: true, enrollments });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load NEP student enrollments' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/enrollments/sync', '/api/admin/nep/enrollments/sync'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const result = await upsertNepStudentEnrollmentsBatchServer(items, admin.username);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to sync NEP enrollments' });
    }
  }
);

apiRouter.delete(
  ['/admin/nep/enrollments/:id', '/api/admin/nep/enrollments/:id'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      await deleteNepStudentEnrollmentServer(String(req.params.id || ''), admin.username);
      return res.json({ success: true });
    } catch (err: any) {
      const msg = err?.message || 'Failed to delete NEP student profile';
      const status = msg.toLowerCase().includes('cannot delete') ? 409 : 400;
      return res.status(status).json({ error: msg });
    }
  }
);

// --- Admin Subject Update Forms ---
apiRouter.get(
  ['/admin/nep/subject-update-forms', '/api/admin/nep/subject-update-forms'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const forms = await listSubjectUpdateFormsServer();
      return res.json({ success: true, forms });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load Subject Update forms' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/subject-update-forms', '/api/admin/nep/subject-update-forms'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const form = await createOrUpdateSubjectUpdateFormServer(req.body || {}, admin.username);
      return res.json({ success: true, form });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to save Subject Update form' });
    }
  }
);

apiRouter.delete(
  ['/admin/nep/subject-update-forms/:formId', '/api/admin/nep/subject-update-forms/:formId'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      await deleteSubjectUpdateFormServer(String(req.params.formId || ''), admin.username);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to delete Subject Update form' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/subject-update-forms/:formId/save', '/api/admin/nep/subject-update-forms/:formId/save'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const result = await saveSubjectUpdateSelectionsServer({
        formId: String(req.params.formId || ''),
        adminUsername: admin.username,
        actionMode: req.body?.actionMode || 'draft',
        entries: Array.isArray(req.body?.entries) ? req.body.entries : [],
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to save Subject Update selections' });
    }
  }
);

apiRouter.post(
  ['/admin/nep/subject-update-forms/:formId/unlock', '/api/admin/nep/subject-update-forms/:formId/unlock'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      await unlockSubjectUpdateFormServer(
        String(req.params.formId || ''),
        admin.username,
        Array.isArray(req.body?.rollNumbers) ? req.body.rollNumbers : undefined
      );
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to unlock Subject Update form' });
    }
  }
);

// --- Admin CIA Forms & Marks ---
apiRouter.get(
  ['/admin/cia/forms', '/api/admin/cia/forms'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const forms = await listCiaFormsServer();
      return res.json({ success: true, forms });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load CIA forms' });
    }
  }
);

apiRouter.post(
  ['/admin/cia/forms', '/api/admin/cia/forms'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const form = await createOrUpdateCiaFormServer(req.body || {}, admin.username);
      return res.json({ success: true, form });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to save CIA form' });
    }
  }
);

apiRouter.get(
  ['/admin/cia/forms/:formId/details', '/api/admin/cia/forms/:formId/details'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const data = await getCiaFormDetailsForAdminServer(String(req.params.formId || ''));
      return res.json({ success: true, ...data });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || 'Failed to load CIA form details' });
    }
  }
);

apiRouter.post(
  ['/admin/cia/forms/:formId/marks', '/api/admin/cia/forms/:formId/marks'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const result = await saveCiaMarksServer({
        formId: String(req.params.formId || ''),
        adminUsername: admin.username,
        finalSubmit: Boolean(req.body?.finalSubmit),
        entries: Array.isArray(req.body?.entries) ? req.body.entries : [],
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to save CIA marks' });
    }
  }
);

apiRouter.post(
  ['/admin/cia/forms/:formId/unlock', '/api/admin/cia/forms/:formId/unlock'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const form = await unlockCiaFormServer(
        String(req.params.formId || ''),
        admin.username,
        typeof req.body?.reason === 'string' ? req.body.reason : undefined
      );
      return res.json({ success: true, form });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to unlock CIA form' });
    }
  }
);

apiRouter.get(
  ['/admin/cia/marks/report', '/api/admin/cia/marks/report'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const admin = await requireVerifiedAdmin(req, res);
      if (!admin) return;
      const marks = await listAllCiaMarksForReportsServer({
        session: typeof req.query.session === 'string' ? req.query.session : undefined,
        semester: typeof req.query.semester === 'string' ? req.query.semester : undefined,
        departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        majorSubjectCode: typeof req.query.majorSubjectCode === 'string' ? req.query.majorSubjectCode : undefined,
        subjectType: typeof req.query.subjectType === 'string' ? req.query.subjectType : undefined,
        subjectCode: typeof req.query.subjectCode === 'string' ? req.query.subjectCode : undefined,
      });
      return res.json({ success: true, marks });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load CIA marks report' });
    }
  }
);

// --- Public/Incharge Scoped Token Endpoints (Server-Validated Scope, Expiry, Revocation & Subject Gating) ---

apiRouter.get(
  ['/incharge/subject-update/:token', '/api/incharge/subject-update/:token'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const data = await getSubjectUpdatePortalPayloadByTokenServer(String(req.params.token || ''));
      return res.json({ success: true, ...data });
    } catch (err: any) {
      const msg = err?.message || 'Invalid Subject Update token';
      return res.status(msg.includes('revoked') || msg.includes('Permission') || msg.includes('mismatch') ? 403 : 404).json({ error: msg, message: msg });
    }
  }
);

apiRouter.post(
  ['/incharge/subject-update/:token/save', '/api/incharge/subject-update/:token/save'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const result = await saveSubjectUpdateSelectionsServer({
        token: String(req.params.token || ''),
        actionMode: req.body?.actionMode === 'submit' ? 'submit' : req.body?.actionMode === 'verify' ? 'verify' : 'draft',
        entries: Array.isArray(req.body?.entries) ? req.body.entries : [],
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save Subject Update selections';
      return res.status(msg.includes('locked') || msg.includes('revoked') || msg.includes('Permission') ? 403 : 400).json({ error: msg, message: msg });
    }
  }
);

apiRouter.get(
  ['/incharge/cia/:token', '/api/incharge/cia/:token'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const data = await getCiaPortalPayloadByTokenServer(String(req.params.token || ''));
      return res.json({ success: true, ...data });
    } catch (err: any) {
      const msg = err?.message || 'Invalid CIA Marks token';
      return res.status(msg.includes('revoked') || msg.includes('Permission') || msg.includes('mismatch') ? 403 : 404).json({ error: msg, message: msg });
    }
  }
);

apiRouter.post(
  ['/incharge/cia/:token/marks', '/api/incharge/cia/:token/marks'],
  async (req: Request, res: Response): Promise<any> => {
    try {
      const result = await saveCiaMarksServer({
        token: String(req.params.token || ''),
        finalSubmit: Boolean(req.body?.finalSubmit),
        entries: Array.isArray(req.body?.entries) ? req.body.entries : [],
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save CIA marks';
      return res.status(msg.includes('locked') || msg.includes('revoked') || msg.includes('Permission') ? 403 : 400).json({ error: msg, message: msg });
    }
  }
);

apiRouter.use((err: any, _req: Request, res: Response, _next: any) => {
  console.error('Unhandled API error:', err);
  if (res.headersSent) return;
  const statusCode = typeof err?.status === 'number' ? err.status : 500;
  return res.status(statusCode).json({
    error: 'Internal Server Error',
    message: err?.message || 'Unexpected server error occurred.',
  });
});
