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
    'admin:audit.verify',
    'admin:data-audit.read',
    'admin:permissions.read',
    'admin:permissions.write',
    'admin:settings.read',
    'admin:settings.write',
    'admin:system.read',
  ],
  content: [
    'content:templates.read',
    'content:templates.write',
    'content:messages.read',
    'content:messages.read-content',
    'content:notifications.send',
    'content:broadcasts.read',
    'content:broadcasts.write',
    'content:announcements.read',
    'content:announcements.write',
    'content:events.read',
    'content:events.write',
    'content:rules.read',
    'content:rules.write',
  ],
  crm: [
    'crm:contacts.read',
    'crm:contacts.write',
    'crm:contacts.remove',
    'crm:deals.read',
    'crm:deals.write',
    'crm:companies.read',
    'crm:companies.write',
    'crm:activities.read',
    'crm:activities.write',
    'crm:pipelines.write',
    'crm:import.write',
  ],
};
// Roles de realm-management que necesita la service account del admin-bff para usar la Admin API.
const adminApiRoles = [
  'view-users',
  'manage-users',
  'query-users',
  'view-realm',
  'view-clients',
  'query-clients',
  'view-events',
  'manage-realm',
  'manage-clients',
];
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
        composites: {
          client: {
            platform: ['platform:admin'],
            admin: ['admin:audit.verify', 'admin:data-audit.read'],
          },
        },
      },
      {
        name: 'admin-auditor',
        description:
          'Consulta y verifica la auditoría (eventos, cambios de datos e integridad) sin ser administrador total',
        composite: true,
        composites: {
          client: {
            admin: ['admin:audit.read', 'admin:audit.verify', 'admin:data-audit.read'],
          },
        },
      },
      {
        name: 'content-manager',
        description:
          'Gestiona plantillas, mensajes, broadcasts, anuncios, eventos y reglas de notificación del servicio de contenido',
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
        composites: { client: { crm: perms.crm.filter((name) => name.endsWith('.read')) } },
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
      // Keycloak >= 26.8 exige en el token de la Admin API la audiencia `<url del realm>/admin/realms/<realm>`,
      // que agrega el client scope `kc-admin-api`. Los clientes importados no lo reciben por defecto: sin él
      // `GET /admin/realms/konnectere/...` responde 401 con un token client_credentials válido.
      // Ojo: la audiencia lleva el host con el que se pidió el token; la llamada a la Admin API debe usar el mismo.
      defaultClientScopes: [
        'web-origins',
        'acr',
        'profile',
        'roles',
        'basic',
        'email',
        'kc-admin-api',
      ],
    },
  ],
  users: [
    {
      username: 'service-account-konnectere-admin-bff',
      enabled: true,
      serviceAccountClientId: 'konnectere-admin-bff',
      clientRoles: { 'realm-management': adminApiRoles },
    },
    {
      username: 'demo.admin',
      enabled: true,
      email: 'demo.admin@example.test',
      emailVerified: true,
      firstName: 'Demo',
      lastName: 'Admin',
      credentials: [{ type: 'password', value: 'DevOnly-Admin-1234', temporary: false }],
      realmRoles: ['platform-admin', 'content-manager'],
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
