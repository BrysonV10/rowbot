import { dbHelpers, initDB } from "./src/db.js";
import * as readline from "readline";
import axios from "axios";

// Ensure DB is initialized
initDB();

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function showMenu() {
    console.log("\n=========================================");
    console.log("             ROWBOT ADMIN              ");
    console.log("=========================================\n");
    console.log("1. Create a Showdown");
    console.log("2. Mass-input pledges for users with 0 pledge");
    console.log("3. Edit a Discord Nickname");
    console.log("4. Grab User Activities from Concept2");
    console.log("5. Exit\n");

    rl.question("Select an option: ", (option) => {
        if (option === '1') {
            createShowdown();
        } else if (option === '2') {
            massInputPledges();
        } else if (option === '3') {
            editNickname();
        } else if (option === '4') {
            grabActivities();
        } else if (option === '5') {
            console.log("Goodbye!");
            rl.close();
            process.exit(0);
        } else {
            console.log("Invalid option.");
            showMenu();
        }
    });
}

function createShowdown() {
    const users = dbHelpers.getAllUsers();
    if (users.length < 2) {
        console.log("Not enough users to create a showdown. Need at least 2.");
        showMenu();
        return;
    }

    console.log("\n--- Registered Users ---");
    users.forEach(u => {
        const name = u.discord_nickname ? u.discord_nickname : u.discord_username;
        console.log(`ID: ${u.id.toString().padEnd(4)} | Name: ${name}`);
    });
    console.log("------------------------\n");

    rl.question("Enter the ID for User 1 (or 'c' to cancel): ", (u1) => {
        if (u1.toLowerCase().trim() === 'c') return showMenu();
        rl.question("Enter the ID for User 2 (or 'c' to cancel): ", (u2) => {
            if (u2.toLowerCase().trim() === 'c') return showMenu();
            const id1 = parseInt(u1.trim(), 10);
            const id2 = parseInt(u2.trim(), 10);

            if (isNaN(id1) || isNaN(id2)) {
                console.error("\n❌ Error: Please provide valid numerical IDs.");
                return showMenu();
            }

            const user1 = users.find(u => u.id === id1);
            const user2 = users.find(u => u.id === id2);

            if (!user1 || !user2) {
                console.error("\n❌ Error: Could not find user with that ID.");
                return showMenu();
            }

            try {
                dbHelpers.addShowdown(id1, id2);
                const n1 = user1.discord_nickname || user1.discord_username;
                const n2 = user2.discord_nickname || user2.discord_username;
                console.log(`\n🎉 Success! Showdown created: ${n1} vs ${n2}`);
            } catch (error) {
                console.error("\n❌ Failed to insert showdown into database:", error.message);
            }

            showMenu();
        });
    });
}

async function massInputPledges() {
    const users = dbHelpers.getAllUsers();
    const zeroPledgeUsers = users.filter(u => !u.pledge || u.pledge === 0);

    if (zeroPledgeUsers.length === 0) {
        console.log("\n✅ All users already have a pledge greater than 0.");
        return showMenu();
    }

    console.log(`\nFound ${zeroPledgeUsers.length} users with 0 pledge.`);
    
    const askPledge = (user) => {
        return new Promise((resolve) => {
            const name = user.discord_nickname || user.discord_username;
            rl.question(`Enter pledge for ${name} (or 's' to skip, 'q' to quit menu): `, (answer) => {
                const ans = answer.trim().toLowerCase();
                if (ans === 'q') {
                    resolve('quit');
                } else if (ans === 's' || ans === '') {
                    resolve('skip');
                } else {
                    const pledge = parseInt(ans, 10);
                    if (isNaN(pledge) || pledge < 0) {
                        console.log("❌ Invalid number. Skipping user.");
                        resolve('skip');
                    } else {
                        dbHelpers.setPledge(user.discord_id, pledge);
                        console.log(`✅ Set pledge to ${pledge} for ${name}`);
                        resolve('next');
                    }
                }
            });
        });
    };

    for (const user of zeroPledgeUsers) {
        const result = await askPledge(user);
        if (result === 'quit') break;
    }

    console.log("\nFinished mass inputting pledges.");
    showMenu();
}

function editNickname() {
    const users = dbHelpers.getAllUsers();
    
    console.log("\n--- Registered Users ---");
    users.forEach(u => {
        const name = u.discord_nickname ? u.discord_nickname : u.discord_username;
        console.log(`ID: ${u.id.toString().padEnd(4)} | Name: ${name}`);
    });
    console.log("------------------------\n");

    rl.question("Enter the ID of the user to edit (or 'c' to cancel): ", (uId) => {
        if (uId.toLowerCase().trim() === 'c') return showMenu();
        const id = parseInt(uId.trim(), 10);

        if (isNaN(id)) {
            console.error("\n❌ Error: Please provide a valid numerical ID.");
            return showMenu();
        }

        const user = users.find(u => u.id === id);

        if (!user) {
            console.error("\n❌ Error: Could not find user with that ID.");
            return showMenu();
        }

        rl.question(`Enter the new nickname for ${user.discord_username} (currently ${user.discord_nickname || 'none'}): `, (newNickname) => {
            const nickname = newNickname.trim() === '' ? null : newNickname.trim();
            dbHelpers.setNicknameById(id, nickname);
            console.log(`\n✅ Success! Nickname for user ID ${id} set to ${nickname || 'none'}`);
            showMenu();
        });
    });
}

function grabActivities() {
    const users = dbHelpers.getAllUsers();
    
    console.log("\n--- Registered Users ---");
    users.forEach(u => {
        const name = u.discord_nickname ? u.discord_nickname : u.discord_username;
        console.log(`ID: ${u.id.toString().padEnd(4)} | Name: ${name}`);
    });
    console.log("------------------------\n");

    rl.question("Enter the ID of the user (or 'c' to cancel): ", async (uId) => {
        if (uId.toLowerCase().trim() === 'c') return showMenu();
        const id = parseInt(uId.trim(), 10);

        if (isNaN(id)) {
            console.error("\n❌ Error: Please provide a valid numerical ID.");
            return showMenu();
        }

        const user = users.find(u => u.id === id);

        if (!user) {
            console.error("\n❌ Error: Could not find user with that ID.");
            return showMenu();
        }

        if (!user.concept2_token) {
            console.error("\n❌ Error: User has not connected a Concept2 account.");
            return showMenu();
        }

        try {
            let token = user.concept2_token;
            let response;
            const startDate = process.env.START_DATE;
            const endDate = process.env.END_DATE;

            const fetchActivities = async (accessToken) => {
                return axios.get('https://log.concept2.com/api/users/me/results', {
                    headers: { 'Authorization': `Bearer ${accessToken}` },
                    params: startDate && endDate ? { from: startDate, to: endDate, type: "rower" } : { type: "rower" }
                });
            };

            try {
                response = await fetchActivities(token);
            } catch (err) {
                if (err?.response?.status === 401) {
                    console.log("Token expired. Attempting to refresh...");
try {
                    const refreshRes = await axios.post("https://log.concept2.com/oauth/access_token", new URLSearchParams({
                        client_id: process.env.CONCEPT2_CLIENT_ID,
                        client_secret: process.env.CONCEPT2_CLIENT_SECRET,
                        grant_type: "refresh_token",
                        scope: "user:read,results:write",
                        refresh_token: user.concept2_refresh_token
                    }));
                    
                    token = refreshRes.data.access_token;
                    dbHelpers.updateTokens(user.discord_id, token, refreshRes.data.refresh_token, user.concept2_account_id);
                    console.log("✅ Token successfully refreshed.");
                    response = await fetchActivities(token);
} catch (refreshErr) {
    if (refreshErr.response?.status === 400 && refreshErr.response?.data?.error === "invalid_grant") {
        dbHelpers.clearTokens(user.discord_id);
        console.error(`Refresh token for ${user.discord_username} was invalidated (invalid_grant). Cleared stored Concept2 tokens; user must re-authenticate via !row-setup.`);
    } else if (refreshErr.response?.status === 403) {
        console.error(`Missing required Concept2 API scope for ${user.discord_username}. User must re-authenticate via !row-setup.`);
    }
    throw refreshErr;
}
                } else {
    if (err?.response?.status === 403) {
        console.error(`Missing required Concept2 API scope for ${user.discord_username}. User must re-authenticate via !row-setup.`);
    }
                    throw err; // rethrow if it's not a 401
                }
            }

            if (response.data && response.data.data) {
                const activities = response.data.data;
                console.log(`\n✅ Successfully fetched ${activities.length} activities for ${user.discord_username}:`);
                if (activities.length > 0) {
                    console.table(activities.map(a => ({
                        ID: a.id,
                        Date: a.date,
                        Distance: a.distance,
                        Time: (a.time / 10).toFixed(1) + 's',
                        Verified: a.verified ? 'Yes' : 'No'
                    })));
                }
            } else {
                console.log("\nNo activities found or invalid response format.");
            }
        } catch (error) {
            console.error("\n❌ Failed to grab activities:", error.response?.data || error.message);
        }

        showMenu();
    });
}

// Start the admin menu
showMenu();
