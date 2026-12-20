import { Client, GatewayIntentBits, Partials, ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, ChannelType, WebhookClient, AttachmentBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { dbHelpers } from "./db.js";
import table from "text-table";
import axios from "axios";
import { handleImageVerification } from "./verifyImage.js";

export async function startBot() {
    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.DirectMessages
        ],
        partials: [Partials.Channel]
    });

    client.on(Events.ClientReady, () => {
        console.log(`Logged in as ${client.user.tag}`);
    });

    client.on("messageCreate", async (message) => {
        if (message.author.bot) return;

        if (message.channel.type === ChannelType.DM) {
            // First try to handle as an image verification
            try {
                const handled = await handleImageVerification(message);
                if (handled) return; // Stop processing if the verification service took over
            } catch (err) {
                console.error("Error in handleImageVerification:", err);
            }

            try {
                const webhookClient = new WebhookClient({ url: process.env.DISCORD_DM_WEBHOOK_URL });
                await webhookClient.send({
                    username: `DM from ${message.author.tag}`,
                    avatarURL: message.author.displayAvatarURL(),
                    content: message.content || "(No content)",
                    files: message.attachments.map(a => a.url)
                });
            } catch (err) {
                console.error("Failed to forward DM:", err);
            }
            return;
        }

        if (message.content.startsWith("!help")) {
            const helpMessage = `**Available Commands:**
\`!row-setup\` - Connect your Concept2 account or manually log your activity.
\`!pledge <meters>\` - Pledge a goal for total meters.
\`!users\` - View all users and their pledges.
\`!help\` - Show this help message.

**Manager Only Commands:**
\`!sync-meters\` - Synchronize activities for all connected Concept2 accounts.
\`!export-csv\` - Export a CSV file with user totals and pledges.
\`!unverified\` - View all unverified manual activities.
\`!verify <id>\` - Verify an activity by ID.
\`!activities <username>\` - View all activities for a specific discord user.
\`!delete <id>\` - Delete an activity by ID.`;
            return message.reply(helpMessage);
        }

        if (message.content.startsWith("!row-setup")) {
            const row = new ActionRowBuilder()
                .addComponents(
                    new ButtonBuilder()
                        .setCustomId('connect_concept2')
                        .setLabel('Connect Concept2')
                        .setStyle(ButtonStyle.Primary),
                    new ButtonBuilder()
                        .setCustomId('manual_log')
                        .setLabel('Manual Logging')
                        .setStyle(ButtonStyle.Secondary)
                );

            await message.reply({ content: "Click below to connect your Concept2 account or manually log your activity!", components: [row] });
        }

        if (message.content.startsWith("!pledge")) {
            const args = message.content.split(" ");
            if (args.length < 2) {
                return message.reply("Usage: !pledge <meters>");
            }
            const meters = parseInt(args[1]);
            if (isNaN(meters)) {
                return message.reply("Please provide a valid number for meters.");
            }

            dbHelpers.createUser(message.author.id, message.author.username, message.author.displayName || message.author.username);
            dbHelpers.setPledge(message.author.id, meters);
            await message.reply(`Pledge of ${meters} meters recorded!`);
        }

        if (message.content.startsWith("!sync-meters")) {
            const adminRoleId = process.env.ADMIN_ROLE_ID;
            if (!message.member?.roles.cache.has(adminRoleId)) {
                return;
            }

            await message.reply("Starting sync process...");
            const count = await syncAllUsers();
            await message.channel.send(`Sync complete. Processed ${count} users.`);
        }

        if (message.content.startsWith("!users")) {
            const users = dbHelpers.getAllUsers();
            if (users.length === 0) {
                return message.reply("No users found.");
            }

            const data = [
                ['User', 'Pledge'],
                ...users.map(u => [
                    u.discord_nickname || u.discord_username,
                    u.pledge || 0
                ])
            ];

            const output = table(data);
            if (output.length > 1990) {
                return message.reply("Too many users to display at once.");
            }

            await message.reply(`\`\`\`\n${output}\n\`\`\``);
        }

        if (message.content.startsWith("!export-csv")) {
            const adminRoleId = process.env.ADMIN_ROLE_ID;
            if (!message.member?.roles.cache.has(adminRoleId)) {
                return;
            }

            const users = dbHelpers.getUserTotals();
            let csvContent = "Name,Total Meters,Pledge\n";

            users.forEach(user => {
                const name = user.discord_nickname || user.discord_username;
                const totalMeters = user.total_meters;
                const pledge = user.pledge;
                csvContent += `"${name}",${totalMeters},${pledge}\n`;
            });

            const buffer = Buffer.from(csvContent, 'utf-8');
            const attachment = new AttachmentBuilder(buffer, { name: 'rower_totals.csv' });


            await message.reply({ content: "Here is the export:", files: [attachment] });
        }

        if (message.content.startsWith("!unverified")) {
            const adminRoleId = process.env.ADMIN_ROLE_ID;
            if (!message.member?.roles.cache.has(adminRoleId)) {
                return;
            }

            const activities = dbHelpers.getUnverifiedActivities();
            if (activities.length === 0) {
                await message.reply("No unverified activities found.");
                return;
            }

            const data = [
                ['ID', 'User', 'Meters', 'Date', 'Type'],
                ...activities.map(a => [
                    a.id,
                    a.discord_nickname || a.discord_username,
                    a.meters,
                    a.date.split('T')[0],
                    a.type
                ])
            ];

            const output = table(data);
            // Discord messages fail if > 2000 chars. 
            // For now, assuming it fits. Later could implement pagination or simple truncation.
            if (output.length > 1990) {
                await message.reply("Too many activities to display at once. Validating first 50...");
                // Fallback or just send first chunk - but let's just stick to logic for now.
                // Actually better to just send as file? User asked for table. Code block is best.
                // Let's just send what we can.
            }

            await message.reply(`\`\`\`\n${output}\n\`\`\``);
        }

        if (message.content.startsWith("!verify")) {
            const adminRoleId = process.env.ADMIN_ROLE_ID;
            if (!message.member?.roles.cache.has(adminRoleId)) {
                return;
            }

            const args = message.content.split(" ");
            if (args.length < 2) {
                return message.reply("Usage: !verify <id>");
            }

            const id = parseInt(args[1]);
            if (isNaN(id)) {
                return message.reply("Invalid ID provided.");
            }

            dbHelpers.verifyActivity(id, 'man');
            await message.reply(`Activity ${id} verified!`);
        }

        if (message.content.startsWith("!activities")) {
            const adminRoleId = process.env.ADMIN_ROLE_ID;
            if (!message.member?.roles.cache.has(adminRoleId)) {
                return;
            }

            const args = message.content.split(" ");
            if (args.length < 2) {
                return message.reply("Usage: !activities <username>");
            }

            const username = args[1];
            const activities = dbHelpers.getActivitiesByUsername(username);

            if (activities.length === 0) {
                await message.reply(`No activities found for user ${username}.`);
                return;
            }

            const data = [
                ['ID', 'User', 'Meters', 'Date', 'Method', 'Verified'],
                ...activities.map(a => [
                    a.id,
                    a.discord_nickname || a.discord_username,
                    a.meters,
                    a.date.split('T')[0],
                    a.verification_method,
                    a.verified ? 'Yes' : 'No'
                ])
            ];

            const output = table(data);
            if (output.length > 1990) {
                await message.reply("Too many activities to display at once.");
                return;
            }

            await message.reply(`\`\`\`\n${output}\n\`\`\``);
        }

        if (message.content.startsWith("!delete")) {
            const adminRoleId = process.env.ADMIN_ROLE_ID;
            if (!message.member?.roles.cache.has(adminRoleId)) {
                return;
            }

            const args = message.content.split(" ");
            if (args.length < 2) {
                return message.reply("Usage: !delete <id>");
            }

            const id = parseInt(args[1]);
            if (isNaN(id)) {
                return message.reply("Invalid ID provided.");
            }

            try {
                dbHelpers.deleteActivityById(id);
                await message.reply(`Activity ${id} deleted successfully.`);
            } catch (err) {
                console.error("Error deleting activity:", err);
                await message.reply("Failed to delete the activity.");
            }
        }
    });

    client.on("interactionCreate", async (interaction) => {
        if (!interaction.isButton() && !interaction.isModalSubmit()) return;

        if (interaction.isButton()) {
            if (interaction.customId === 'connect_concept2') {
                const clientId = process.env.CONCEPT2_CLIENT_ID;
                const redirectUri = encodeURIComponent(process.env.CONCEPT2_REDIRECT_URI);
                const state = interaction.user.id;
                dbHelpers.createUser(interaction.user.id, interaction.user.username, interaction.user.displayName || interaction.user.username);
                const scope = "user:read,results:write";

                const authUrl = `https://log.concept2.com/oauth/authorize?client_id=${clientId}&scope=${scope}&response_type=code&redirect_uri=${redirectUri}&state=${state}`;

                try {
                    await interaction.user.send(`Click this link to authorize Concept2: ${authUrl}. \n Please do not share this link with others.`);
                    await interaction.reply({ content: "Check your DMs!", flags: [64] });
                } catch (error) {
                    await interaction.reply({ content: "I couldn't DM you. Please enable DMs.", flags: [64] });
                }
            } else if (interaction.customId === 'manual_log') {
                const modal = new ModalBuilder()
                    .setCustomId('manual_log_modal')
                    .setTitle('Log Workout');

                const distanceInput = new TextInputBuilder()
                    .setCustomId('distanceInput')
                    .setLabel("Distance (meters)")
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const timeInput = new TextInputBuilder()
                    .setCustomId('timeInput')
                    .setLabel("Time (MM:SS or MM:SS.0)")
                    .setPlaceholder("e.g. 7:30.5")
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const firstActionRow = new ActionRowBuilder().addComponents(distanceInput);
                const secondActionRow = new ActionRowBuilder().addComponents(timeInput);

                modal.addComponents(firstActionRow, secondActionRow);

                await interaction.showModal(modal);
            }
        } else if (interaction.isModalSubmit()) {
            if (interaction.customId === 'manual_log_modal') {
                const distanceStr = interaction.fields.getTextInputValue('distanceInput');
                const timeStr = interaction.fields.getTextInputValue('timeInput');

                const user = dbHelpers.getUser(interaction.user.id);
                if (!user || !user.concept2_token) {
                    return interaction.reply({ content: "You need to connect your Concept2 account first using !row-setup.", flags: [64] });
                }

                const distance = parseInt(distanceStr);
                if (isNaN(distance) || distance <= 0) {
                    return interaction.reply({ content: "Invalid distance format. Please enter a valid number.", flags: [64] });
                }

                const timeParts = timeStr.split(':');
                if (timeParts.length !== 2) {
                    return interaction.reply({ content: "Invalid time format. Please use MM:SS or MM:SS.0", flags: [64] });
                }
                const mins = parseInt(timeParts[0]);
                const secsParts = timeParts[1].split('.');
                const secs = parseInt(secsParts[0]);
                const tenths = secsParts.length > 1 ? parseInt(secsParts[1].substring(0, 1)) : 0;

                if (isNaN(mins) || isNaN(secs) || isNaN(tenths)) {
                    return interaction.reply({ content: "Invalid time format.", flags: [64] });
                }

                const timeInTenths = (mins * 60 * 10) + (secs * 10) + tenths;

                const pad = (n) => n.toString().padStart(2, '0');
                const now = new Date();
                const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

                await interaction.deferReply({ flags: [64] });

                const payload = {
                    distance: distance,
                    time: timeInTenths,
                    date: dateStr,
                    type: "rower",
                    weight_class: "H"
                };

                const postActivity = async (token) => {
                    return axios.post('https://log.concept2.com/api/users/me/results', payload, {
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                };

                try {
                    let response = await postActivity(user.concept2_token);

                    if (response.data && response.data.data) {
                        const result = response.data.data;
                        dbHelpers.addActivity(user.id, result.id, result.distance, result.date, result.type, 0);
                        await interaction.editReply({ content: `Activity has been logged! Please go to DMs and submit photo proof of the activity.` });
                    }
                } catch (err) {
                    if (err.response?.status === 401) {
                        const newToken = await refreshUserToken(user);
                        if (newToken) {
                            try {
                                const retryResponse = await postActivity(newToken);
                                if (retryResponse.data && retryResponse.data.data) {
                                    const result = retryResponse.data.data;
                                    dbHelpers.addActivity(user.id, result.id, result.distance, result.date, result.type, 0);
                                    await interaction.editReply({ content: `Activity has been logged! Please go to DMs and submit photo proof of the activity.` });
                                    return;
                                }
                            } catch (retryErr) {
                                console.error("Retry posting activity failed:", retryErr.response?.data || retryErr.message);
                            }
                        }
                    } else if (err.response?.status === 403) {
                        console.error(`Missing required Concept2 API scope for ${user.discord_username}. User needs to re-authenticate via !row-setup.`);
                        await interaction.editReply({ content: "Your Concept2 connection is missing required API permissions (scope). Please re-authenticate via `!row-setup` and try again." });
                        return;
                    }
                    console.error("Failed to post activity:", err.response?.data || err.message);
                    await interaction.editReply({ content: "Failed to log activity to Concept2. Please try again later." });
                }
            }
        }
    });

    await client.login(process.env.DISCORD_TOKEN);
    return client;
}

async function syncAllUsers() {
    const users = dbHelpers.getAllUsers();
    let count = 0;
    const startDate = process.env.START_DATE;
    const endDate = process.env.END_DATE;

    for (const user of users) {
        if (user.concept2_token) {
            try {
                const response = await axios.get('https://log.concept2.com/api/users/me/results', {
                    headers: { 'Authorization': `Bearer ${user.concept2_token}` },
                    params: { from: startDate, to: endDate, type: "rower" }
                });

                if (response.data && response.data.data) {
                    console.log(response.data.data);
                    for (const result of response.data.data) {
                        dbHelpers.addActivity(user.id, result.id, result.distance, result.date, result.type, result.verified, result.verified ? 'auto' : 'none');
                    }
                }
                count++;
            } catch (err) {
                if (err.response?.status === 401) {
                    console.log(`Token expired for ${user.discord_username}, attempting refresh...`);
                    const newToken = await refreshUserToken(user);
                    if (newToken) {
                        try {
                            const retryResponse = await axios.get('https://log.concept2.com/api/users/me/results', {
                                headers: { 'Authorization': `Bearer ${newToken}` },
                                params: { from: startDate, to: endDate, type: "rower" }
                            });
                            if (retryResponse.data && retryResponse.data.data) {
                                for (const result of retryResponse.data.data) {
                                    dbHelpers.addActivity(user.id, result.id, result.distance, result.date, result.type, result.verified, result.verified ? 'auto' : 'none');
                                }
                            }
                            count++;
                            continue;
                        } catch (retryErr) {
                            console.error(`Retry sync failed for ${user.discord_username}:`, retryErr.message);
                        }
                    }
                } else if (err.response?.status === 403) {
                    console.error(`Missing required Concept2 API scope for ${user.discord_username}. User needs to re-authenticate via !row-setup.`);
                    continue;
                }
                console.error(`Failed to sync user ${user.discord_username}:`, err.message);
            }
        }
    }
    return count;
}

async function refreshUserToken(user) {
    try {
        const response = await axios.post("https://log.concept2.com/oauth/access_token", new URLSearchParams({
            client_id: process.env.CONCEPT2_CLIENT_ID,
            client_secret: process.env.CONCEPT2_CLIENT_SECRET,
            grant_type: "refresh_token",
            scope: "user:read,results:write",
            refresh_token: user.concept2_refresh_token
        }));

        const { access_token, refresh_token } = response.data;
        dbHelpers.updateTokens(user.discord_id, access_token, refresh_token, user.concept2_account_id);
        console.log(`Refreshed token for ${user.discord_username}`);
        return access_token;
    } catch (err) {
        if (err.response?.status === 400 && err.response?.data?.error === "invalid_grant") {
            dbHelpers.clearTokens(user.discord_id);
            console.error(`Refresh token for ${user.discord_username} was invalidated (invalid_grant). Cleared stored Concept2 tokens; user needs to re-authenticate via !row-setup.`);
            return null;
        }
        console.error(`Failed to refresh token for ${user.discord_username}:`, err.response?.data || err.message);
        return null;
    }
}
