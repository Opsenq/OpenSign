// fix_db_v2.js
// Run this script in mongosh to fix the database state (VERSION 2 - PROPER PARSE OBJECTS)
// Usage: sudo docker exec -i esign-mongo mongosh eSignDB < fix_db_v2.js

print("Starting Database Repair V2 (Parse Object Format)...");

function generateParseId() {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var result = '';
    for (var i = 0; i < 10; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

// 1. Populate Migrationdb to prevent re-running old migrations
var migrations = [
    "20231110174122-update_setclp.cjs",
    "20231220171155-create_template_cls.cjs",
    "20240110100110-update_document_cls_cjs.cjs",
    "20240306123606-add_fields_contracts_users_cjs.cjs",
    "20240408133151-update_contracts_document_cls.cjs",
    "20240521184801-update_contracts_document_cls_cjs.cjs",
    "20240527194216-update_contracts_template_cls_cjs.cjs",
    "20240701151539-update_contracts_users_cls_cjs.cjs",
    "20240708200454-create_multiuser_classes.cjs",
    "20240710163936-addfield_declinereason_doc_cls.cjs",
    "20240723162947-update_teams_org_clp.cjs",
    "20240726114557-update_teams_org_clp.cjs",
    "20240726114557-update_contracts_template_cjs.cjs",
    "20240806141611-update_contracts_users_cjs.cjs",
    "20240822201043-addfield_doccls_cjs.cjs",
    "20240903170628-update_contracts_document_cls_cjs.cjs",
    "20240913121404-add_isenableotp_doc.cjs",
    "20240926163209-add_istourenabled_doc_cjs.cjs",
    "20241004104551-fileadapterId_doccls.cjs",
    "20241106180102-add_signaturetype_field.cjs",
    "20241114175425-add_notifyonsignatures_field.cjs",
    "20241205115937-add_bcc_field_cjs.cjs",
    "20241205163817-add_redirecturl_field_cjs.cjs",
    "20241227112339-update_contracts_document_cls_cjs.cjs",
    "20241227125916-update_contracts_template_cls_cjs.cjs",
    "20250411095519-add_templateid_field.cjs",
    "20250424104819-change_permission.cjs",
    "20250427105912-add_name_field_user_cls.cjs",
    "20250801113339-add_contact_field.cjs",
    "20250811191810-add_datafiles_field.cjs",
    "20251204134401-add_stamp_field_contracts_signature_cls_cjs.cjs",
    "20251217162504-add_pencolors_field.cjs",
    "20260116140000-external_auth_clp.cjs"
];

// First, clear any bad entries we made previously (where _id is not a string or doesn't look like a parse ID)
// Actually, just delete all and re-populate is safer, or check if name exists.
// Let's delete documents that lack _created_at which our previous script did.
db.getCollection("Migrationdb").deleteMany({ _created_at: { $exists: false } });

migrations.forEach(function (name) {
    // Check if exists properly
    var exists = db.getCollection("Migrationdb").findOne({ name: name });

    if (!exists) {
        var newId = generateParseId();
        var now = new Date();

        db.getCollection("Migrationdb").insertOne({
            _id: newId,
            name: name,
            timestamp: now,
            _created_at: now,
            _updated_at: now
        });
        print("Marked migration as done (Parse Format): " + name);
    } else {
        print("Migration already exists: " + name);
    }
});

// Create Migrationdb Schema entry just in case
db.getCollection("_SCHEMA").updateOne(
    { _id: "Migrationdb" },
    {
        $set: {
            "_metadata": {
                "class_permissions": {
                    get: {}, find: {}, count: {}, create: {}, update: {}, delete: {}, addField: {}, protectedFields: {}
                }
            } // Open permissions for migration tool
        }
    },
    { upsert: true }
);


// 2. Fix CLPs again (just to be sure)
var commonCLP = {
    get: { requiresAuthentication: true },
    find: { requiresAuthentication: true },
    count: { requiresAuthentication: true },
    create: { requiresAuthentication: true },
    update: { requiresAuthentication: true },
    delete: { requiresAuthentication: true },
    addField: {},
    protectedFields: {}
};

var classesToFix = [
    "contracts_Document",
    "contracts_Signature",
    "contracts_Template",
    "contracts_Contactbook",
    "contracts_Users",
    "partners_DataFiles",
    "partners_TenantCredits"
];

classesToFix.forEach(function (className) {
    db.getCollection("_SCHEMA").updateOne(
        { _id: className },
        { $set: { "_metadata.class_permissions": commonCLP } },
        { upsert: true } // Ensure it exists
    );
    print("Ensured schema/permissions for: " + className);
});

// Fix partners_Tenant (no delete)
db.getCollection("_SCHEMA").updateOne(
    { _id: "partners_Tenant" },
    {
        $set: {
            "_metadata.class_permissions": {
                get: { requiresAuthentication: true },
                find: { requiresAuthentication: true },
                count: { requiresAuthentication: true },
                create: { requiresAuthentication: true },
                update: { requiresAuthentication: true },
                delete: {},
                addField: {},
                protectedFields: {}
            }
        }
    }
);

print("Database Repair V2 Complete!");
