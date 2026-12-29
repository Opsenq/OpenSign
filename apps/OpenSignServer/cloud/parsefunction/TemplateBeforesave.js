import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH, MAX_NOTE_LENGTH } from '../../Utils.js';

async function TemplateBeforeSave(request) {
  if (!request.original) {
    if (request.user && !request.master) {
      // A client may not choose another user as the owner of its template.
      request.object.set('CreatedBy', request.user);
      const extUserQuery = new Parse.Query('contracts_Users');
      extUserQuery.equalTo('UserId', request.user);
      const extUser = await extUserQuery.first({ useMasterKey: true });
      if (!extUser) {
        throw new Parse.Error(
          Parse.Error.OPERATION_FORBIDDEN,
          'This account has no workspace to create templates in.'
        );
      }
      request.object.set('ExtUserPtr', {
        __type: 'Pointer',
        className: 'contracts_Users',
        objectId: extUser.id,
      });
    }
    const validations = [
      { field: 'Name', max: MAX_NAME_LENGTH },
      { field: 'Note', max: MAX_NOTE_LENGTH },
      { field: 'Description', max: MAX_DESCRIPTION_LENGTH },
    ];

    for (const { field, max } of validations) {
      const value = request.object?.get(field);
      if (value && value.length > max) {
        throw new Parse.Error(
          Parse.Error.VALIDATION_ERROR,
          `The "${field}" field must be at most ${max} characters long.`
        );
      }
    }

    const TimeToCompleteDays = request.object.get('TimeToCompleteDays') || 15;
    const RemindOnceInEvery = request?.object?.get('RemindOnceInEvery') || 5;
    const AutoReminder = request?.object?.get('AutomaticReminders') || false;
    const reminderCount = TimeToCompleteDays / RemindOnceInEvery;
    if (AutoReminder && reminderCount > 15) {
      throw new Parse.Error(Parse.Error.INVALID_QUERY, 'only 15 reminder allowed');
    }
  } else if (request.user && !request.master) {
    const oldCreatedBy = request.original.get('CreatedBy');
    if (oldCreatedBy) request.object.set('CreatedBy', oldCreatedBy);
    const oldExtUser = request.original.get('ExtUserPtr');
    if (oldExtUser) request.object.set('ExtUserPtr', oldExtUser);
  }
  try {
    if (!request.original) {
      // below code is used to update template when user sent template or self signed
      const template = request.object;

      // Update count in contracts_Users class
      const query = new Parse.Query('contracts_Users');
      query.equalTo('objectId', template.get('ExtUserPtr').id);

      try {
        const contractUser = await query.first({ useMasterKey: true });
        if (contractUser) {
          contractUser.increment('TemplateCount', 1);
          await contractUser.save(null, { useMasterKey: true });
        } else {
          // Create new entry if not found
          const ContractsUsers = Parse.Object.extend('contracts_Users');
          const newContractUser = new ContractsUsers();
          newContractUser.set('TemplateCount', 1);
          await newContractUser.save(null, { useMasterKey: true });
        }
      } catch (error) {
        console.log('Error updating template count in contracts_Users: ' + error.message);
      }
    }
  } catch (err) {
    console.log('err in template beforesave', err.message);
  }
}
export default TemplateBeforeSave;
