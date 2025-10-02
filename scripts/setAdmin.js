const path = require('path');
// .env 파일의 절대 경로를 지정합니다.
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const mongoose = require('mongoose');
// User 모델의 절대 경로를 지정합니다.
const User = require(path.resolve(__dirname, '../models/user'));

const dbUrl = process.env.DB_URL;
const usernameToMakeAdmin = process.argv[2];

if (!usernameToMakeAdmin) {
    console.error('관리자로 지정할 사용자의 이름을 입력해주세요.');
    console.log('사용법: node scripts/setAdmin.js <username>');
    process.exit(1);
}

async function setAdmin() {
    // DB_URL이 로드되었는지 확인합니다.
    if (!dbUrl) {
        console.error('오류: DB_URL이 .env 파일에 설정되지 않았거나 파일을 읽을 수 없습니다.');
        process.exit(1);
    }

    try {
        await mongoose.connect(dbUrl);
        console.log('MongoDB에 성공적으로 연결되었습니다.');

        const user = await User.findOne({ username: usernameToMakeAdmin });

        if (!user) {
            console.error(`'${usernameToMakeAdmin}' 사용자를 찾을 수 없습니다.`);
            return;
        }

        user.isAdmin = true;
        await user.save();

        console.log(`'${user.username}' 사용자가 성공적으로 관리자로 지정되었습니다.`);

    } catch (error) {
        console.error('관리자 지정 중 오류가 발생했습니다:', error);
    } finally {
        if (mongoose.connection.readyState === 1) {
            await mongoose.disconnect();
            console.log('MongoDB 연결이 종료되었습니다.');
        }
    }
}

setAdmin();
