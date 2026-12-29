/**
 * Creates the classes and fields OpenSign needs on a fresh database, with
 * class-level permissions that keep one external user's workspace away from
 * another.
 *
 * The upstream migrations are normally run by parse-dbtool. This deployment
 * starts from an empty MongoDB, and without these classes the first document
 * create fails with "Permission denied" (class does not exist / addField).
 * Everything here is idempotent and runs after Parse Server has started.
 */
import Parse from 'parse/node.js';

const auth = () => ({ requiresAuthentication: true });

const AUTHENTICATED_CLP = {
  get: auth(),
  find: auth(),
  count: auth(),
  create: auth(),
  update: auth(),
  delete: auth(),
  // Authenticated clients may add a new field on first use (OpenSign adds
  // fields over time), but anonymous callers may not.
  addField: auth(),
  protectedFields: {},
};

const USER_CLP = {
  get: auth(),
  find: auth(),
  count: auth(),
  // No public signup in external-auth deployments: accounts come from the
  // parent app's signed token, not from POST /users.
  create: {},
  update: auth(),
  delete: auth(),
  addField: auth(),
  protectedFields: {},
};

const classes = {
  partners_Tenant: {
    fields: {
      UserId: ['Pointer', '_User'],
      ContactNumber: 'String',
      IsActive: 'Boolean',
      TenantName: 'String',
      EmailAddress: 'String',
      CreatedBy: ['Pointer', '_User'],
      Domain: 'String',
      Logo: 'String',
      RequestBody: 'String',
      RequestSubject: 'String',
      CompletionBody: 'String',
      CompletionSubject: 'String',
    },
  },
  partners_TenantCredits: {
    fields: {
      PartnersTenant: ['Pointer', 'partners_Tenant'],
      usedStorage: 'Number',
    },
  },
  partners_DataFiles: {
    fields: {
      FileUrl: 'String',
      FileName: 'String',
      FileSize: 'Number',
      TenantPtr: ['Pointer', 'partners_Tenant'],
      UserId: ['Pointer', '_User'],
    },
  },
  contracts_Organizations: {
    fields: {
      Name: 'String',
      IsActive: 'Boolean',
      TenantId: ['Pointer', 'partners_Tenant'],
      CreatedBy: ['Pointer', '_User'],
      ExtUserId: ['Pointer', 'contracts_Users'],
    },
  },
  contracts_Teams: {
    fields: {
      Name: 'String',
      IsActive: 'Boolean',
      ParentId: ['Pointer', 'contracts_Teams'],
      OrganizationId: ['Pointer', 'contracts_Organizations'],
      Ancestors: 'Array',
    },
  },
  contracts_Users: {
    fields: {
      UserRole: 'String',
      TenantId: ['Pointer', 'partners_Tenant'],
      UserId: ['Pointer', '_User'],
      Name: 'String',
      Phone: 'String',
      Email: 'String',
      JobTitle: 'String',
      IsContactEntry: 'Boolean',
      Company: 'String',
      HeaderDocId: 'Boolean',
      CreatedBy: ['Pointer', '_User'],
      Webhook: 'String',
      ShareWithTeam: 'Boolean',
      IsDisabled: 'Boolean',
      OrganizationId: ['Pointer', 'contracts_Organizations'],
      TeamIds: 'Array',
      TourStatus: 'Array',
      ExternalUserId: 'String',
    },
  },
  contracts_Contactbook: {
    fields: {
      UserRole: 'String',
      TenantId: ['Pointer', 'partners_Tenant'],
      UserId: ['Pointer', '_User'],
      TourStatus: 'Array',
      Name: 'String',
      Phone: 'String',
      Email: 'String',
      JobTitle: 'String',
      Company: 'String',
      CreatedBy: ['Pointer', '_User'],
      ExtUserPtr: ['Pointer', 'contracts_Users'],
      IsDeleted: 'Boolean',
    },
  },
  contracts_Signature: {
    fields: {
      SignatureName: 'String',
      SignText: 'String',
      ImageURL: 'String',
      SignTextFont: 'String',
      InitialsText: 'String',
      InitialsFont: 'String',
      Initials: 'String',
      Stamp: 'String',
      UserId: ['Pointer', '_User'],
    },
  },
  contracts_Template: {
    fields: {
      Name: 'String',
      URL: 'String',
      Note: 'String',
      Signers: 'Array',
      Type: 'String',
      Description: 'String',
      ExtUserPtr: ['Pointer', 'contracts_Users'],
      SignedUrl: 'String',
      AuditTrail: 'Array',
      Placeholders: 'Array',
      CreatedBy: ['Pointer', '_User'],
      ExpiryDate: 'Date',
      SendinOrder: 'Boolean',
      AutomaticReminders: 'Boolean',
      IsCompleted: 'Boolean',
      IsDeclined: 'Boolean',
      RemindOnceInEvery: 'Number',
      TimeToCompleteDays: 'Number',
      SentToOthers: 'Boolean',
      EnablePhoneOTP: 'Boolean',
      AgreementValidUntil: 'Date',
      Recipients: 'Array',
      Clauses: 'Array',
      AgreementDelta: 'Array',
      SharedWith: 'Array',
      Bcc: 'Array',
      RedirectUrl: 'String',
      PenColors: 'Array',
    },
  },
  contracts_Document: {
    fields: {
      Name: 'String',
      URL: 'String',
      Note: 'String',
      EnableEmailOTP: 'Boolean',
      Signers: 'Array',
      Type: 'String',
      Description: 'String',
      ExtUserPtr: ['Pointer', 'contracts_Users'],
      SignedUrl: 'String',
      AuditTrail: 'Array',
      Placeholders: 'Array',
      Folder: ['Pointer', 'contracts_Document'],
      CreatedBy: ['Pointer', '_User'],
      ExpiryDate: 'Date',
      SendinOrder: 'Boolean',
      AutomaticReminders: 'Boolean',
      IsCompleted: 'Boolean',
      IsDeclined: 'Boolean',
      RemindOnceInEvery: 'Number',
      TimeToCompleteDays: 'Number',
      SentToOthers: 'Boolean',
      EnablePhoneOTP: 'Boolean',
      AgreementValidUntil: 'Date',
      Recipients: 'Array',
      Clauses: 'Array',
      AgreementDelta: 'Array',
      OriginIp: 'String',
      NextReminderDate: 'Date',
      Declinereason: 'String',
      IsEnableOTP: 'Boolean',
      IsTourEnabled: 'Boolean',
      FileAdapterId: 'String',
      SignatureType: 'String',
      NotifyOnSignatures: 'Boolean',
      Bcc: 'Array',
      RedirectUrl: 'String',
      TemplateId: ['Pointer', 'contracts_Template'],
      PenColors: 'Array',
      IsArchive: 'Boolean',
      DocSentAt: 'Date',
      DownloadFilenameFormat: 'String',
      AllowModifications: 'Boolean',
    },
  },
  defaultdata_Otp: {
    fields: {
      Email: 'String',
      OTP: 'Number',
    },
  },
};

function addField(schema, name, type) {
  if (Array.isArray(type)) {
    if (type[0] === 'Pointer') schema.addPointer(name, type[1]);
    return;
  }
  switch (type) {
    case 'String': schema.addString(name); break;
    case 'Number': schema.addNumber(name); break;
    case 'Boolean': schema.addBoolean(name); break;
    case 'Date': schema.addDate(name); break;
    case 'Array': schema.addArray(name); break;
    case 'Object': schema.addObject(name); break;
    default: break;
  }
}

async function ensureClass(name, fields, clp) {
  const schema = new Parse.Schema(name);
  let current = null;
  try {
    current = await schema.get();
  } catch {
    current = null;
  }

  if (!current) {
    for (const [field, type] of Object.entries(fields)) addField(schema, field, type);
    schema.setCLP(clp);
    await schema.save({ useMasterKey: true });
    return 'created';
  }

  const existing = current.fields ?? {};
  for (const [field, type] of Object.entries(fields)) {
    if (!(field in existing)) addField(schema, field, type);
  }
  schema.setCLP(clp);
  await schema.update({ useMasterKey: true });
  return 'updated';
}

/**
 * Ensure every class OpenSign's external-auth flow needs exists, has its core
 * fields and requires an authenticated caller. In external-auth mode also
 * closes public Parse signup so nobody can squat an external_user_id.
 */
export async function ensureCoreSchemas() {
  // This module shares the parse/node.js singleton with user provisioning.
  // Use the server's own local address: the public SERVER_URL may go through
  // a proxy that is not ready yet while the container starts.
  const port = process.env.PORT || 8080;
  const mountPath = process.env.PARSE_MOUNT || '/app';
  Parse.applicationId = process.env.APP_ID || 'opensign';
  Parse.javaScriptKey = '';
  Parse.masterKey = process.env.MASTER_KEY;
  Parse.serverURL = `http://127.0.0.1:${port}${mountPath}`;

  const created = [];
  const updated = [];
  for (const [name, spec] of Object.entries(classes)) {
    const result = await ensureClass(name, spec.fields, AUTHENTICATED_CLP);
    (result === 'created' ? created : updated).push(name);
  }

  let signup = 'unchanged';
  if (process.env.EXTERNAL_AUTH_MODE === 'true') {
    await ensureClass('_User', {}, USER_CLP);
    signup = 'blocked';
  }

  console.log('Database schema ready', { created, updated, publicSignup: signup });
  return { created, updated, signupBlocked: signup === 'blocked' };
}

export default ensureCoreSchemas;
