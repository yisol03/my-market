const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const mongoosePaginate = require('mongoose-paginate-v2');

const productSchema = new Schema({
    name: String,
    price: Number,
    description: String,
    location: String,
    category: {
        type: String,
        enum: ['디지털', '가구', '의류', '도서', '기타'],
    },
    images: [
        {
            url: String,
            filename: String,
        }
    ],
    status: {
        type: String,
        enum: ['판매중', '예약중', '거래완료'],
        default: '판매중'
    },
    author: {
        type: Schema.Types.ObjectId,
        ref: 'User',
    },
    buyer: {
        type: Schema.Types.ObjectId,
        ref: 'User'
    },
    comments: [
        {
            type: Schema.Types.ObjectId,
            ref: 'Comment',
        },
    ],
    likes: [
        {
            user: {
                type: Schema.Types.ObjectId,
                ref: 'User'
            },
            createdAt: {
                type: Date,
                default: Date.now
            }
        }
    ],
}, { timestamps: true });

productSchema.plugin(mongoosePaginate);

module.exports = mongoose.model('Product', productSchema);
