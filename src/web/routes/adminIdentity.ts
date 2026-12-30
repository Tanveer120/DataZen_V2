import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { notFoundError, validationError } from "../../server/domain/errors/AppError.js";
import * as adminRepo from "../../server/repositories/adminIdentityRepo.js";
import * as adminService from "../../server/services/adminIdentityService.js";
import { AdminUsersView, AdminUserDetailView } from "../views/admin/AdminUsersView.js";
import { AdminRolesView, AdminDirectoryView, AdminSignInsView } from "../views/admin/AdminIdentityViews.js";

const uuidParamSchema = z.string().uuid();
const assignOverrideSchema = z.object({
  userId: z.string().uuid(),
  roleId: z.string().uuid(),
  effect: z.enum(["GRANT", "DENY"]),
  reason: z.string().max(500).optional(),
});
const userOverrideBodySchema = z.object({
  roleId: z.string().uuid(),
  effect: z.enum(["GRANT", "DENY"]),
  reason: z.string().max(500).optional(),
});
const mappingBodySchema = z.object({
  adGroupSid: z.string().trim().min(5).max(128),
  adGroupName: z.string().trim().min(1).max(256),
  roleId: z.string().uuid(),
});
const roleBodySchema = z.object({
  roleCode: z.string().trim().min(2).max(64),
  roleName: z.string().trim().min(1).max(128),
  description: z.string().max(500).optional(),
  permissions: z.union([z.string().max(128), z.array(z.string().max(128)).max(200)]).optional(),
});

function parseUuidParam(value: unknown, label: string): string {
  const parsed = uuidParamSchema.safeParse(value);
  if (!parsed.success) throw validationError(`Invalid ${label} ID.`);
  return parsed.data;
}

function actorMeta(req: Request): adminService.IdentityAuditActor {
  return {
    actorId: req.auth?.userId,
    actorUsername: req.auth?.username,
    actorPermissions: req.auth?.permissions,
    requestId: req.id ? String(req.id) : null,
    ipAddress: req.ip ?? null,
    userAgent: req.headers["user-agent"] ?? null,
  };
}

export function createAdminIdentityRouter(): Router {
  const router = Router();
  router.use("/admin", authenticatePage);

  router.get("/admin/users", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const search = typeof req.query.search === "string" ? req.query.search.slice(0, 128) : undefined;
    const { users, rolesData } = await withConnection(async (conn) => {
      const u = await adminRepo.listUsers(conn, search);
      const r = await adminRepo.listRolesAndPermissions(conn);
      return { users: u, rolesData: r };
    });
    res.type("html").send(
      String(
        AdminUsersView({
          users,
          roles: rolesData.roles,
          search,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/admin/users/assign-role", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    const parsed = assignOverrideSchema.safeParse(req.body);
    if (!parsed.success) {
      throw validationError("Invalid user role override request.");
    }
    const meta = actorMeta(req);
    await withConnection((conn) =>
      adminService.saveUserOverride(conn, {
        userId: parsed.data.userId,
        roleId: parsed.data.roleId,
        effect: parsed.data.effect,
        reason: parsed.data.reason?.trim() || "Assigned via Users console",
        actorId: req.auth!.userId,
        actorPermissions: req.auth!.permissions,
        actorUsername: meta.actorUsername,
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      })
    );
    res.redirect(303, "/admin/users");
  });

  router.get("/admin/users/:userId", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const userId = parseUuidParam(req.params.userId, "user");
    const data = await withConnection(async (conn) => {
      const user = await adminRepo.getUserDetail(conn, userId);
      if (!user) throw notFoundError("User not found");
      const overrides = await adminRepo.listUserOverrides(conn, userId);
      const rolesData = await adminRepo.listRolesAndPermissions(conn);
      return { user, overrides, roles: rolesData.roles };
    });

    res.type("html").send(
      String(
        AdminUserDetailView({
          ...data,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/admin/users/:userId/disable", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    const userId = parseUuidParam(req.params.userId, "user");
    await withConnection((conn) =>
      adminService.setUserAccessEnabled(conn, req.auth!.userId, userId, false, undefined, actorMeta(req))
    );
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post("/admin/users/:userId/enable", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    const userId = parseUuidParam(req.params.userId, "user");
    await withConnection((conn) =>
      adminService.setUserAccessEnabled(conn, req.auth!.userId, userId, true, undefined, actorMeta(req))
    );
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post("/admin/users/:userId/revoke-sessions", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    const userId = parseUuidParam(req.params.userId, "user");
    await withConnection((conn) => adminService.revokeAllSessionsForUser(conn, userId, actorMeta(req)));
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post("/admin/users/:userId/overrides", authorize("admin.surface", "user.manage"), async (req: Request, res: Response) => {
    const userId = parseUuidParam(req.params.userId, "user");
    const parsed = userOverrideBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw validationError("Invalid role override request.");
    }
    const meta = actorMeta(req);
    await withConnection((conn) =>
      adminService.saveUserOverride(conn, {
        userId,
        roleId: parsed.data.roleId,
        effect: parsed.data.effect,
        reason: parsed.data.reason?.trim() || undefined,
        actorId: req.auth!.userId,
        actorPermissions: req.auth!.permissions,
        actorUsername: meta.actorUsername,
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      })
    );
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post(
    "/admin/users/:userId/overrides/:overrideId/delete",
    authorize("admin.surface", "user.manage"),
    async (req: Request, res: Response) => {
      const userId = parseUuidParam(req.params.userId, "user");
      const overrideId = parseUuidParam(req.params.overrideId, "override");
      await withConnection((conn) => adminService.removeUserOverride(conn, userId, overrideId, actorMeta(req)));
      res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
    }
  );

  router.get("/admin/roles", authorize("admin.surface", "role.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { roles, permissions } = await withConnection((conn) => adminRepo.listRolesAndPermissions(conn));
    res.type("html").send(
      String(AdminRolesView({ roles, permissions, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/admin/roles", authorize("admin.surface", "role.manage"), async (req: Request, res: Response) => {
    const parsed = roleBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw validationError("Invalid role definition.");
    }
    const rawPerms = parsed.data.permissions;
    const perms = Array.isArray(rawPerms) ? rawPerms : rawPerms ? [rawPerms] : [];
    const meta = actorMeta(req);
    await withConnection((conn) =>
      adminService.createCustomRole(conn, {
        roleCode: parsed.data.roleCode,
        roleName: parsed.data.roleName,
        description: parsed.data.description?.trim() || undefined,
        permissionCodes: perms,
        actorId: meta.actorId,
        actorUsername: meta.actorUsername,
        actorPermissions: meta.actorPermissions,
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      })
    );
    res.redirect(303, "/admin/roles");
  });

  router.post("/admin/roles/:roleId/permissions", authorize("admin.surface", "role.manage"), async (req: Request, res: Response) => {
    const roleId = parseUuidParam(req.params.roleId, "role");
    const body = req.body as { roleCode?: unknown; permissions?: unknown };
    const roleCode = typeof body.roleCode === "string" ? body.roleCode.slice(0, 64) : "";
    const rawPerms = body.permissions;
    const perms = Array.isArray(rawPerms)
      ? rawPerms.filter((p): p is string => typeof p === "string" && p.length <= 128).slice(0, 200)
      : typeof rawPerms === "string" && rawPerms.length <= 128
        ? [rawPerms]
        : [];
    await withConnection((conn) => adminService.updateRolePermissions(conn, roleCode, roleId, perms, actorMeta(req)));
    res.redirect(303, "/admin/roles");
  });

  router.get("/admin/directory", authorize("admin.surface", "directory.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const data = await withConnection(async (conn) => {
      const mappings = await adminRepo.listGroupMappings(conn);
      const rolesData = await adminRepo.listRolesAndPermissions(conn);
      return { mappings, roles: rolesData.roles };
    });
    res.type("html").send(
      String(AdminDirectoryView({ ...data, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/admin/directory/mappings", authorize("admin.surface", "directory.manage"), async (req: Request, res: Response) => {
    const parsed = mappingBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw validationError("Invalid AD group mapping request.");
    }
    const meta = actorMeta(req);
    await withConnection((conn) =>
      adminService.saveGroupMapping(conn, {
        adGroupSid: parsed.data.adGroupSid,
        adGroupName: parsed.data.adGroupName,
        roleId: parsed.data.roleId,
        actorId: req.auth!.userId,
        actorPermissions: req.auth!.permissions,
        actorUsername: meta.actorUsername,
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      })
    );
    res.redirect(303, "/admin/directory");
  });

  router.get("/admin/signins", authorize("audit.view"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const attempts = await withConnection((conn) => adminRepo.listLoginAttempts(conn));
    res.type("html").send(
      String(AdminSignInsView({ attempts, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  return router;
}
