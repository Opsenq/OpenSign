/**
 * Migration to set permissive CLPs for external auth mode
 * This allows authenticated users to create/read/update documents
 */
exports.up = async Parse => {
    console.log('Setting CLPs for external auth compatibility...');

    // contracts_Document - allow authenticated users full access
    const docSchema = new Parse.Schema('contracts_Document');
    docSchema.setCLP({
        get: { requiresAuthentication: true },
        find: { requiresAuthentication: true },
        count: { requiresAuthentication: true },
        create: { requiresAuthentication: true },
        update: { requiresAuthentication: true },
        delete: { requiresAuthentication: true },
        addField: {},
        protectedFields: {}
    });
    await docSchema.update({ useMasterKey: true });
    console.log('Updated CLP for contracts_Document');

    // partners_DataFiles - allow authenticated users to create
    const dataFilesSchema = new Parse.Schema('partners_DataFiles');
    dataFilesSchema.setCLP({
        get: { requiresAuthentication: true },
        find: { requiresAuthentication: true },
        count: { requiresAuthentication: true },
        create: { requiresAuthentication: true },
        update: { requiresAuthentication: true },
        delete: { requiresAuthentication: true },
        addField: {},
        protectedFields: {}
    });
    await dataFilesSchema.update({ useMasterKey: true });
    console.log('Updated CLP for partners_DataFiles');

    // partners_TenantCredits - allow authenticated users to read/create
    const tenantCreditsSchema = new Parse.Schema('partners_TenantCredits');
    tenantCreditsSchema.setCLP({
        get: { requiresAuthentication: true },
        find: { requiresAuthentication: true },
        count: { requiresAuthentication: true },
        create: { requiresAuthentication: true },
        update: { requiresAuthentication: true },
        delete: {},
        addField: {},
        protectedFields: {}
    });
    await tenantCreditsSchema.update({ useMasterKey: true });
    console.log('Updated CLP for partners_TenantCredits');

    // contracts_Signature - allow authenticated users full access
    const signatureSchema = new Parse.Schema('contracts_Signature');
    signatureSchema.setCLP({
        get: { requiresAuthentication: true },
        find: { requiresAuthentication: true },
        count: { requiresAuthentication: true },
        create: { requiresAuthentication: true },
        update: { requiresAuthentication: true },
        delete: { requiresAuthentication: true },
        addField: {},
        protectedFields: {}
    });
    await signatureSchema.update({ useMasterKey: true });
    console.log('Updated CLP for contracts_Signature');

    // contracts_Template - allow authenticated users full access
    const templateSchema = new Parse.Schema('contracts_Template');
    templateSchema.setCLP({
        get: { requiresAuthentication: true },
        find: { requiresAuthentication: true },
        count: { requiresAuthentication: true },
        create: { requiresAuthentication: true },
        update: { requiresAuthentication: true },
        delete: { requiresAuthentication: true },
        addField: {},
        protectedFields: {}
    });
    await templateSchema.update({ useMasterKey: true });
    console.log('Updated CLP for contracts_Template');

    // contracts_Contactbook - allow authenticated users full access
    const contactbookSchema = new Parse.Schema('contracts_Contactbook');
    contactbookSchema.setCLP({
        get: { requiresAuthentication: true },
        find: { requiresAuthentication: true },
        count: { requiresAuthentication: true },
        create: { requiresAuthentication: true },
        update: { requiresAuthentication: true },
        delete: { requiresAuthentication: true },
        addField: {},
        protectedFields: {}
    });
    await contactbookSchema.update({ useMasterKey: true });
    console.log('Updated CLP for contracts_Contactbook');

    console.log('CLP migration complete!');
};

exports.down = async Parse => {
    // Reverting would require knowing the original CLPs
    // For safety, we don't auto-revert CLP changes
    console.log('CLP revert not implemented - manual intervention required');
};
