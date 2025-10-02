const mongoose = require('mongoose');
const passportLocalMongoose = require('passport-local-mongoose');

const Schema = mongoose.Schema;

const userSchema = new Schema({
    email: {
        type: String,
        unique: true,
        sparse: true
    },
    location: String,
    resetPasswordToken: String,
    resetPasswordExpires: Date,
    reviews: [
        {
            body: String,
            rating: Number,
            author: {
                type: Schema.Types.ObjectId,
                ref: 'User'
            }
        }
    ],
    isAdmin: {
        type: Boolean,
        default: false
    }
    // passport-local-mongoose가 username, hash, salt 필드를 자동으로 추가합니다.
});

userSchema.plugin(passportLocalMongoose);

module.exports = mongoose.model('User', userSchema);
