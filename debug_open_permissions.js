// debug_open_permissions.js
// Makes partners_TenantCredits PUBLIC to test if 404 is due to permissions
db.getCollection("_SCHEMA").updateOne(
    { _id: "partners_TenantCredits" },
    {
        $set: {
            "_metadata.class_permissions": {
                get: { "*": true },
                find: { "*": true },
                count: { "*": true },
                create: { "*": true },
                update: { "*": true },
                delete: { "*": true },
                addField: {},
                protectedFields: {}
            }
        }
    }
);
print("Permissions for partners_TenantCredits set to PUBLIC.");
