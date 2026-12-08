import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { notFoundError } from "../../server/domain/errors/AppError.js";
import * as adminRepo from "../../server/repositories/adminIdentityRepo.js";
import * as adminService from "../../server/services/adminIdentityService.js";
import { AdminUsersView, AdminUserDetailView } from "../views/admin/AdminUsersView.js";
import { AdminRolesView, AdminDirectoryView, AdminSignInsView } from "../views/admin/AdminIdentityViews.js";

export function createAdminIdentityRouter(): Router {
  const router = Router();
  router.use("/admin", authenticatePage, authorize("admin.surface"));

  router.get("/admin/users", authorize("user.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const [users, rolesData] = await withConnection((conn) =>
      Promise.all([adminRepo.listUsers(conn, search), adminRepo.listRolesAndPermissions(conn)])
    );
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

  router.post("/admin/users/assign-role", authorize("user.manage"), async (req: Request, res: Response) => {
    const { userId, roleId, effect, reason } = req.body as {
      userId: string;
      roleId: string;
      effect?: "GRANT" | "DENY";
      reason?: string;
    };
    await withConnection((conn) =>
      adminService.saveUserOverride(conn, {
        userId,
        roleId,
        effect: effect === "DENY" ? "DENY" : "GRANT",
        reason: reason?.trim() || "Assigned via Users console",
        actorId: req.auth!.userId,
      })
    );
    res.redirect(303, "/admin/users");
  });

  router.get("/admin/users/:userId", authorize("user.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const userId = String(req.params.userId);
    const data = await withConnection(async (conn) => {
      const user = await adminRepo.getUserDetail(conn, userId);
      if (!user) throw notFoundError("User not found");
      const [overrides, rolesData] = await Promise.all([
        adminRepo.listUserOverrides(conn, userId),
        adminRepo.listRolesAndPermissions(conn),
      ]);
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

  router.post("/admin/users/:userId/disable", authorize("user.manage"), async (req: Request, res: Response) => {
    const userId = String(req.params.userId);
    await withConnection((conn) => adminService.setUserAccessEnabled(conn, req.auth!.userId, userId, false));
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post("/admin/users/:userId/enable", authorize("user.manage"), async (req: Request, res: Response) => {
    const userId = String(req.params.userId);
    await withConnection((conn) => adminService.setUserAccessEnabled(conn, req.auth!.userId, userId, true));
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post("/admin/users/:userId/revoke-sessions", authorize("user.manage"), async (req: Request, res: Response) => {
    const userId = String(req.params.userId);
    await withConnection((conn) => adminService.revokeAllSessionsForUser(conn, userId));
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post("/admin/users/:userId/overrides", authorize("user.manage"), async (req: Request, res: Response) => {
    const userId = String(req.params.userId);
    const { roleId, effect, reason } = req.body as { roleId: string; effect: "GRANT" | "DENY"; reason?: string };
    await withConnection((conn) =>
      adminService.saveUserOverride(conn, {
        userId,
        roleId,
        effect: effect === "DENY" ? "DENY" : "GRANT",
        reason,
        actorId: req.auth!.userId,
      })
    );
    res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
  });

  router.post(
    "/admin/users/:userId/overrides/:overrideId/delete",
    authorize("user.manage"),
    async (req: Request, res: Response) => {
      const userId = String(req.params.userId);
      const overrideId = String(req.params.overrideId);
      await withConnection((conn) => adminService.removeUserOverride(conn, overrideId));
      res.redirect(303, `/admin/users/${encodeURIComponent(userId)}`);
    }
  );

  router.get("/admin/roles", authorize("role.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { roles, permissions } = await withConnection((conn) => adminRepo.listRolesAndPermissions(conn));
    res.type("html").send(
      String(AdminRolesView({ roles, permissions, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/admin/roles", authorize("role.manage"), async (req: Request, res: Response) => {
    const body = req.body as {
      roleCode?: string;
      roleName?: string;
      description?: string;
      permissions?: string | string[];
    };
    const perms = Array.isArray(body.permissions)
      ? body.permissions
      : body.permissions
        ? [body.permissions]
        : [];
    await withConnection((conn) =>
      adminService.createCustomRole(conn, {
        roleCode: String(body.roleCode ?? ""),
        roleName: String(body.roleName ?? ""),
        description: body.description,
        permissionCodes: perms,
      })
    );
    res.redirect(303, "/admin/roles");
  });

  router.post("/admin/roles/:roleId/permissions", authorize("role.manage"), async (req: Request, res: Response) => {
    const roleId = String(req.params.roleId);
    const roleCode = String((req.body as { roleCode?: string }).roleCode ?? "");
    const rawPerms = (req.body as { permissions?: string | string[] }).permissions;
    const perms = Array.isArray(rawPerms) ? rawPerms : rawPerms ? [rawPerms] : [];
    await withConnection((conn) => adminService.updateRolePermissions(conn, roleCode, roleId, perms));
    res.redirect(303, "/admin/roles");
  });

  router.get("/admin/directory", authorize("directory.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const data = await withConnection(async (conn) => {
      const [mappings, rolesData] = await Promise.all([
        adminRepo.listGroupMappings(conn),
        adminRepo.listRolesAndPermissions(conn),
      ]);
      return { mappings, roles: rolesData.roles };
    });
    res.type("html").send(
      String(AdminDirectoryView({ ...data, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/admin/directory/mappings", authorize("directory.manage"), async (req: Request, res: Response) => {
    const { adGroupSid, adGroupName, roleId } = req.body as {
      adGroupSid: string;
      adGroupName: string;
      roleId: string;
    };
    await withConnection((conn) =>
      adminService.saveGroupMapping(conn, { adGroupSid, adGroupName, roleId, actorId: req.auth!.userId })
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
