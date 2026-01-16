#!/bin/bash
cd /opt/apps/esign/OpenSign

# Update the secret safely
sed -i 's|^EXTERNAL_JWT_SECRET=.*|EXTERNAL_JWT_SECRET="secret123"|' .env.prod

# Verify the change
echo "Verifying change:"
grep EXTERNAL_JWT_SECRET .env.prod

# Restart containers
echo "Restarting containers..."
sudo docker compose down
sudo docker compose up -d

echo "Done!"
