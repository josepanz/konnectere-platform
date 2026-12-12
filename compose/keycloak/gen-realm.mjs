// Generador del realm de DEV: node compose/keycloak/gen-realm.mjs > compose/keycloak/konnectere-realm.json
// Todas las credenciales son de desarrollo y están marcadas como tales.
const perms = {
  platform: ['platform:admin'],
  auth: ['auth:sessions.read', 'auth:sessions.revoke'],
  admin: [
    'admin:users.read',
    'admin:users.write',
    'admin:roles.read',
    'admin:roles.write',
    'admin:audit.read',
  ],
  content: [
    'content:templates.read',
    'content:templates.write',
    'content:messages.read',
    'content:messages.read-content',
    'content:notifications.send',
  ],
  crm: [
    'crm:contacts.read',
    'crm:contacts.write',
    'crm:contacts.remove',
    'crm:deals.read',
    'crm:deals.write',
  ],
};
const resourceClient = (clientId) => ({
  clientId,
  name: `Permisos del módulo ${clientId}`,
  enabled: true,
  protocol: 'openid-connect',
  bearerOnly: true,
  publicClient: false,
});
const clientRoles = Object.fromEntries(
  Object.entries(perms).map(([client, list]) => [
    client,
    list.map((name) => ({ name, description: `Permiso ${name}`, clientRole: true })),
  ]),
);
const realm = {
  realm: 'konnectere',
  enabled: true,
  displayName: 'Konnectere (DEV)',
  sslRequired: 'none',
  registrationAllowed: false,
  loginWithEmailAllowed: true,
  resetPasswordAllowed: true,
  accessTokenLifespan: 300,
  ssoSessionIdleTimeout: 1800,
  roles: {
    realm: [
      {
        name: 'platform-admin',
        description: 'Superadministrador de la plataforma',
        composite: true,
        composites: { client: { platform: ['platform:admin'] } },
      },
      {
        name: 'content-manager',
        description: 'Gestiona plantillas, mensajes y notificaciones del servicio de contenido',
        composite: true,
        composites: { client: { content: perms.content } },
      },
      {
        name: 'crm-manager',
        description: 'Gestiona contactos y oportunidades',
        composite: true,
        composites: { client: { crm: perms.crm } },
      },
      {
        name: 'crm-viewer',
        description: 'Sólo lectura en CRM',
        composite: true,
        composites: { client: { crm: ['crm:contacts.read', 'crm:deals.read'] } },
      },
    ],
    client: clientRoles,
  },
  clients: [
    ...Object.keys(perms).map(resourceClient),
    {
      clientId: 'konnectere-auth-bff',
      name: 'Konnectere Auth BFF',
      enabled: true,
      protocol: 'openid-connect',
      publicClient: false,
      clientAuthenticatorType: 'client-secret',
      secret: 'dev-only-client-secret-change-me',
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false,
      fullScopeAllowed: true,
      rootUrl: 'http://localhost:3001',
      redirectUris: ['http://localhost:5173/*', 'http://localhost:3001/*'],
      webOrigins: ['http://localhost:5173', 'http://localhost:3001'],
      attributes: {
        'post.logout.redirect.uris': 'http://localhost:5173/*',
        'pkce.code.challenge.method': 'S256',
      },
    },
    {
      clientId: 'konnectere-admin-bff',
      name: 'Konnectere Admin BFF (Admin API)',
      enabled: true,
      protocol: 'openid-connect',
      publicClient: false,
      secret: 'dev-only-admin-client-secret-change-me',
      standardFlowEnabled: false,
      serviceAccountsEnabled: true,
    },
  ],
  users: [
    {
      username: 'demo.admin',
      enabled: true,
      email: 'demo.admin@example.test',
      emailVerified: true,
      firstName: 'Demo',
      lastName: 'Admin',
      credentials: [{ type: 'password', value: 'DevOnly-Admin-1234', temporary: false }],
      realmRoles: ['platform-admin'],
    },
    {
      username: 'demo.viewer',
      enabled: true,
      email: 'demo.viewer@example.test',
      emailVerified: true,
      firstName: 'Demo',
      lastName: 'Viewer',
      credentials: [{ type: 'password', value: 'DevOnly-Viewer-1234', temporary: false }],
      realmRoles: ['crm-viewer'],
    },
  ],
};
process.stdout.write(`${JSON.stringify(realm, null, 2)}\n`);
