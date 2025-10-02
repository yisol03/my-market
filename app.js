if (process.env.NODE_ENV !== 'production') {
    require('dotenv').config();
}

const express = require('express');
const mongoose = require('mongoose');
const methodOverride = require('method-override');
const session = require('express-session');
const passport = require('passport');
const LocalStrategy = require('passport-local');
const multer = require('multer');
const { storage, cloudinary } = require('./cloudinary');
const http = require('http');
const { Server } = require('socket.io');
const async = require('async');
const crypto = require('crypto');

const flash = require('connect-flash');

const User = require('./models/user');
const Product = require('./models/product');
const Comment = require('./models/comment');
const Conversation = require('./models/conversation');
const Message = require('./models/message');
const Post = require('./models/post');
const postRoutes = require('./routes/posts');
const TransactionReview = require('./models/transactionReview');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const port = 3000;
const dbUrl = process.env.DB_URL;

// --- 기본 설정 ---
mongoose
    .connect(dbUrl)
    .then(async () => {
        console.log('MongoDB에 성공적으로 연결되었습니다.');
        console.log('사용자 이메일 인덱스를 확인하고 업데이트합니다...');
        try {
            await mongoose.connection.collection('users').dropIndex('email_1');
            console.log('기존 email_1 인덱스를 삭제했습니다.');
        } catch (err) {
            if (err.code === 27) { // IndexNotFound
                console.log('기존 email_1 인덱스가 없어 삭제를 건너뜁니다.');
            } else {
                console.error('인덱스 삭제 중 오류:', err);
            }
        }
        try {
            await User.syncIndexes();
            console.log('사용자 모델 인덱스를 성공적으로 동기화했습니다.');
        } catch (err) {
            console.error('인덱스 동기화 중 오류:', err);
        }
    })
    .catch((err) => console.error('MongoDB 연결 오류:', err));
mongoose.set('strictQuery', true);

app.set('view engine', 'ejs');
app.set('views', './views');
app.use(express.urlencoded({ extended: true }));
app.use(express.json()); // JSON 요청 본문 파싱
app.use(methodOverride('_method'));
const upload = multer({ storage });

// --- 세션 및 Passport 설정 ---
const sessionConfig = {
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
};
app.use(session(sessionConfig));
app.use(flash()); // flash 미들웨어 초기화
app.use(passport.initialize());
app.use(passport.session());

passport.use(new LocalStrategy(User.authenticate()));
passport.serializeUser(User.serializeUser());
passport.deserializeUser(User.deserializeUser());

// --- 미들웨어 ---
app.use(async (req, res, next) => {
    res.locals.currentUser = req.user;
    if (req.user) {
        res.locals.unreadMessages = await Message.countDocuments({ receiver: req.user._id, isRead: false });
    } else {
        res.locals.unreadMessages = 0;
    }
    res.locals.success = req.flash('success');
    res.locals.error = req.flash('error');
    next();
});

const isLoggedIn = (req, res, next) => {
    if (!req.isAuthenticated()) {
        return res.redirect('/login');
    }
    next();
};

const isAdmin = (req, res, next) => {
    if (!req.isAuthenticated() || !req.user.isAdmin) {
        req.flash('error', '관리자 권한이 없습니다.');
        return res.redirect('/products');
    }
    next();
};

const isAuthor = async (req, res, next) => {
    const { id } = req.params;
    const product = await Product.findById(id);
    if (!product.author.equals(req.user._id)) {
        return res.redirect(`/products/${id}`);
    }
    next();
};

const isCommentAuthor = async (req, res, next) => {
    const { commentId } = req.params;
    const comment = await Comment.findById(commentId);
    if (!comment.author.equals(req.user._id)) {
        return res.redirect(`/products/${id}`);
    }
    next();
};

// --- 라우트 ---
// 메인 페이지
app.get('/', async (req, res) => {
    const recentProducts = await Product.find({ status: { $ne: '거래완료' } }).sort({ createdAt: -1 }).limit(6);
    const recentAnnouncements = await Post.find({ boardType: 'announcement' }).sort({ createdAt: -1 }).limit(5);
    const recentPosts = await Post.find({ boardType: 'general' }).sort({ createdAt: -1 }).limit(5);
    
    res.render('index', {
        products: recentProducts,
        announcements: recentAnnouncements,
        posts: recentPosts
    });
});

// --- 게시판 라우트 ---
app.use('/posts', postRoutes);

// 상품 목록 & 검색
app.get('/products', async (req, res) => {
    const { page = 1, sort = 'newest', search, category, location, minPrice, maxPrice } = req.query;
    const filter = { status: { $ne: '거래완료' } };

    if (search) {
        filter.name = { $regex: search, $options: 'i' };
    }
    if (location) {
        filter.location = { $regex: location, $options: 'i' };
    }
    if (category) {
        filter.category = category;
    }
    if (minPrice || maxPrice) {
        filter.price = {};
        if (minPrice) {
            filter.price.$gte = minPrice;
        }
        if (maxPrice) {
            filter.price.$lte = maxPrice;
        }
    }

    let sortOption = {};
    if (sort === 'price_asc') {
        sortOption = { price: 1 };
    } else if (sort === 'price_desc') {
        sortOption = { price: -1 };
    } else {
        sortOption = { createdAt: -1 };
    }

    const options = {
        page: parseInt(page, 10),
        limit: 9,
        sort: sortOption
    };

    const products = await Product.paginate(filter, options);
    res.render('products/index', { products, query: req.query });
});



// 카테고리별 상품
app.get('/products/new', isLoggedIn, (req, res) => {
    res.render('products/new');
});

// 새 상품 등록
app.post('/products', isLoggedIn, upload.array('images', 5), async (req, res) => {
    const newProduct = new Product(req.body);
    newProduct.author = req.user._id;
    newProduct.images = req.files.map(f => ({ url: f.path, filename: f.filename }));
    if (!newProduct.price) {
        newProduct.price = 0;
    }
    await newProduct.save();
    req.flash('success', '성공적으로 새 상품을 등록했습니다!');
    res.redirect(`/products/${newProduct._id}`);
});

// 상품 상세
app.get('/products/:id', async (req, res) => {
    const product = await Product.findById(req.params.id)
        .populate('author')
        .populate('buyer')
        .populate({
            path: 'comments',
            populate: {
                path: 'author'
            }
        });

    if (!product) {
        req.flash('error', '상품을 찾을 수 없습니다.');
        return res.redirect('/products');
    }

    const reviews = await TransactionReview.find({ product: product._id }).populate('reviewer');

    res.render('products/show', { product, reviews });
});

// 상품 수정 폼
app.get('/products/:id/edit', isLoggedIn, isAuthor, async (req, res) => {
    const product = await Product.findById(req.params.id);
    res.render('products/edit', { product });
});

// 상품 수정
app.put('/products/:id', isLoggedIn, isAuthor, upload.array('images', 5), async (req, res) => {
    const { id } = req.params;
    const product = await Product.findById(id);

    // Update fields from form
    product.name = req.body.name;
    product.price = req.body.price || 0;
    product.location = req.body.location;
    product.category = req.body.category;
    product.description = req.body.description;

    // Add new images from multer
    const newImages = req.files.map(f => ({ url: f.path, filename: f.filename }));
    product.images.push(...newImages);
    
    // Delete old images
    if (req.body.deleteImages) {
        for (let filename of req.body.deleteImages) {
            await cloudinary.uploader.destroy(filename);
        }
        await product.updateOne({ $pull: { images: { filename: { $in: req.body.deleteImages } } } });
    }

    await product.save();
    req.flash('success', '상품 정보를 성공적으로 수정했습니다!');
    res.redirect(`/products/${id}`);
});

// 상품 상태 수정
app.put('/products/:id/status', isLoggedIn, isAuthor, async (req, res) => {
    const { id } = req.params;
    const { status, buyerUsername } = req.body;

    let updateData = { status };

    if (status === '거래완료' && buyerUsername) {
        try {
            const buyer = await User.findOne({ username: buyerUsername });
            if (!buyer) {
                req.flash('error', '구매자 아이디를 찾을 수 없습니다.');
                return res.redirect(`/products/${id}`);
            }
            if (buyer._id.equals(req.user._id)) {
                req.flash('error', '자기 자신을 구매자로 지정할 수 없습니다.');
                return res.redirect(`/products/${id}`);
            }
            updateData.buyer = buyer._id;
        } catch (e) {
            req.flash('error', '구매자를 찾는 중 오류가 발생했습니다.');
            return res.redirect(`/products/${id}`);
        }
    } else if (status === '거래완료' && !buyerUsername) {
        req.flash('error', '거래완료 상태로 변경하려면 구매자 아이디를 입력해야 합니다.');
        return res.redirect(`/products/${id}`);
    }

    await Product.findByIdAndUpdate(id, updateData);
    req.flash('success', '상품 상태를 성공적으로 변경했습니다!');
    res.redirect(`/products/${id}`);
});

// 상품 삭제
app.delete('/products/:id', isLoggedIn, isAuthor, async (req, res) => {
    await Product.findByIdAndDelete(req.params.id);
    req.flash('success', '상품을 성공적으로 삭제했습니다!');
    res.redirect('/products');
});

// 찜하기/취소하기 라우트
app.post('/products/:id/like', isLoggedIn, async (req, res) => {
    const { id } = req.params;
    const userId = req.user._id;

    const product = await Product.findById(id);
    if (!product) {
        req.flash('error', '상품을 찾을 수 없습니다.');
        return res.redirect('/products');
    }

    // 옛날/새로운 데이터 구조를 모두 처리하기 위한 로직
    const isLikedAsObject = product.likes.some(like => like.user && like.user.equals(userId));
    const isLikedAsId = product.likes.includes(userId);

    if (isLikedAsObject) {
        // 새로운 구조의 찜 취소
        await Product.findByIdAndUpdate(id, { $pull: { likes: { user: userId } } });
    } else if (isLikedAsId) {
        // 옛날 구조의 찜 취소
        await Product.findByIdAndUpdate(id, { $pull: { likes: userId } });
    } else {
        // 찜 추가 (새로운 구조로)
        await Product.findByIdAndUpdate(id, { $addToSet: { likes: { user: userId } } });
    }

    res.redirect(`/products/${id}`);
});

// 마이페이지
app.get('/mypage', isLoggedIn, async (req, res) => {
    const products = await Product.find({ author: req.user._id });
    res.render('mypage', { products });
});

// 찜 목록 페이지
app.get('/wishlist', isLoggedIn, async (req, res) => {
    const likedProducts = await Product.find({ 
        $or: [{ 'likes.user': req.user._id }, { likes: req.user._id }] 
    }).sort({ createdAt: -1 });
    res.render('wishlist', { products: likedProducts });
});

// --- 거래 후기 라우트 ---
app.get('/products/:id/review', isLoggedIn, async (req, res) => {
    const product = await Product.findById(req.params.id);
    res.render('reviews/new', { product });
});

app.post('/products/:id/review', isLoggedIn, async (req, res) => {
    const { id } = req.params;
    const { rating, comment } = req.body;

    const product = await Product.findById(id).populate('author').populate('buyer');
    if (!product || product.status !== '거래완료') {
        req.flash('error', '후기를 작성할 수 없는 상품입니다.');
        return res.redirect(`/products/${id}`);
    }

    const isSeller = product.author.equals(req.user._id);
    const isBuyer = product.buyer && product.buyer.equals(req.user._id);

    if (!isSeller && !isBuyer) {
        req.flash('error', '후기를 작성할 권한이 없습니다.');
        return res.redirect(`/products/${id}`);
    }

    const reviewee = isSeller ? product.buyer : product.author;
    const role = isSeller ? 'seller' : 'buyer';

    // 이미 후기를 작성했는지 확인
    const existingReview = await TransactionReview.findOne({ product: id, reviewer: req.user._id });
    if (existingReview) {
        req.flash('error', '이미 이 거래에 대한 후기를 작성했습니다.');
        return res.redirect(`/products/${id}`);
    }

    const newReview = new TransactionReview({
        product: id,
        reviewer: req.user._id,
        reviewee: reviewee._id,
        role,
        rating,
        comment
    });

    await newReview.save();
    req.flash('success', '거래 후기를 성공적으로 등록했습니다!');
    res.redirect(`/users/${reviewee._id}`);
});

// --- 사용자 프로필 및 리뷰 라우트 ---
app.get('/users/:id', async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) {
            req.flash('error', '사용자를 찾을 수 없습니다.');
            return res.redirect('/products');
        }

        const transactionReviews = await TransactionReview.find({ reviewee: user._id })
            .populate('reviewer')
            .populate('product');

        let averageRating = 0;
        if (transactionReviews.length > 0) {
            const totalRating = transactionReviews.reduce((sum, review) => sum + review.rating, 0);
            averageRating = (totalRating / transactionReviews.length).toFixed(1);
        }

        res.render('users/profile', { 
            profileUser: user, 
            transactionReviews, 
            averageRating 
        });

    } catch (e) {
        req.flash('error', '사용자를 찾는 중 오류가 발생했습니다.');
        res.redirect('/products');
    }
});



// --- 대화(쪽지) 라우트 ---
app.get('/conversations', isLoggedIn, async (req, res) => {
    const conversations = await Conversation.find({ participants: req.user._id })
        .sort({ updatedAt: -1 })
        .populate('participants', 'username')
        .populate({
            path: 'lastMessage',
            populate: {
                path: 'sender',
                select: 'username'
            }
        });
    res.render('conversations/index', { conversations });
});

// 대화 시작/찾기
app.post('/conversations', isLoggedIn, async (req, res) => {
    const { receiverId } = req.body;
    const senderId = req.user._id;

    if (senderId === receiverId) {
        req.flash('error', '자기 자신과는 대화할 수 없습니다.');
        return res.redirect(req.headers.referer || '/products');
    }

    let conversation = await Conversation.findOne({
        participants: { $all: [senderId, receiverId] }
    });

    if (!conversation) {
        conversation = new Conversation({
            participants: [senderId, receiverId]
        });
        await conversation.save();
    }

    res.redirect(`/conversations/${conversation._id}`);
});

// 특정 대화 보기
app.get('/conversations/:id', isLoggedIn, async (req, res) => {
    const { id } = req.params;
    const conversation = await Conversation.findById(id).populate('participants');
    
    if (!conversation || !conversation.participants.some(p => p.equals(req.user._id))) {
        req.flash('error', '접근 권한이 없습니다.');
        return res.redirect('/conversations');
    }

    const messages = await Message.find({ conversation: id }).sort({ createdAt: 'asc' }).populate('sender');
    
    await Message.updateMany(
        { conversation: id, receiver: req.user._id, isRead: false },
        { isRead: true }
    );

    res.render('conversations/show', { conversation, messages });
});

// 메시지 보내기
app.post('/conversations/:id/messages', isLoggedIn, async (req, res) => {
    const { id } = req.params;
    const conversation = await Conversation.findById(id);

    if (!conversation || !conversation.participants.some(p => p.equals(req.user._id))) {
        req.flash('error', '접근 권한이 없습니다.');
        return res.redirect('/conversations');
    }

    const otherParticipant = conversation.participants.find(p => !p.equals(req.user._id));

    const message = new Message({
        conversation: id,
        sender: req.user._id,
        receiver: otherParticipant,
        body: req.body.body
    });

    await message.save();

    conversation.lastMessage = message._id;
    await conversation.save();

    // 실시간 알림 보내기
    io.to(otherParticipant._id.toString()).emit('newNotification', { 
        message: `'${req.user.username}'님으로부터 새로운 쪽지가 도착했습니다.` 
    });

    res.redirect(`/conversations/${id}`);
});

// --- 댓글 라우트 ---
app.post('/products/:id/comments', isLoggedIn, async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) {
        req.flash('error', '상품을 찾을 수 없습니다.');
        return res.redirect('/products');
    }

    const comment = new Comment({ text: req.body.text, author: req.user._id });
    product.comments.push(comment);

    await comment.save();
    await product.save();

    // 상품 주인에게 실시간 알림 보내기 (자신이 단 댓글 제외)
    if (!product.author.equals(comment.author)) {
        io.to(product.author.toString()).emit('newNotification', {
            message: `'${product.name}' 상품에 새로운 댓글이 달렸습니다.`
        });
    }

    req.flash('success', '성공적으로 새 댓글을 등록했습니다!');
    res.redirect(`/products/${product._id}`);
});

app.delete('/products/:id/comments/:commentId', isLoggedIn, isCommentAuthor, async (req, res) => {
    const { id, commentId } = req.params;
    await Product.findByIdAndUpdate(id, { $pull: { comments: commentId } });
    await Comment.findByIdAndDelete(commentId);
    req.flash('success', '댓글을 성공적으로 삭제했습니다!');
    res.redirect(`/products/${id}`);
});

// --- 인증 라우트 --- (기존과 동일)
app.post('/users/check-username', async (req, res) => {
    const { username } = req.body;
    const user = await User.findOne({ username });
    res.json({ available: !user });
});

app.get('/register', (req, res) => {
    res.render('register');
});

app.post('/register', async (req, res, next) => {
    try {
        const { email, username, password } = req.body;
        const user = new User({ email, username });
        const registeredUser = await User.register(user, password);
        req.login(registeredUser, (err) => {
            if (err) return next(err);
            req.flash('success', 'My Market에 오신 것을 환영합니다!');
            res.redirect('/products');
        });
    } catch (e) {
        req.flash('error', e.message);
        res.redirect('/register');
    }
});

app.get('/forgot', (req, res) => {
    res.render('forgot');
});

app.post('/forgot', (req, res, next) => {
    async.waterfall([
        (done) => {
            crypto.randomBytes(20, (err, buf) => {
                const token = buf.toString('hex');
                done(err, token);
            });
        },
        (token, done) => {
            User.findOne({ email: req.body.email }, (err, user) => {
                if (!user) {
                    req.flash('error', '해당 이메일로 가입된 계정이 없습니다.');
                    return res.redirect('/forgot');
                }

                user.resetPasswordToken = token;
                user.resetPasswordExpires = Date.now() + 3600000; // 1 hour

                user.save((err) => {
                    done(err, token, user);
                });
            });
        },
        (token, user, done) => {
            // 실제 이메일 발송 대신, 콘솔에 링크를 출력합니다.
            console.log('--- 비밀번호 재설정 안내 ---');
            console.log('아래 링크를 클릭하여 비밀번호를 재설정하세요:\n');
            console.log(`http://${req.headers.host}/reset/${token}`);
            console.log('---------------------------');

            req.flash('success', '비밀번호 재설정 링크가 포함된 이메일이 발송되었습니다. (실제로는 콘솔에 출력됨)');
            res.redirect('/forgot');
        }
    ], (err) => {
        if (err) return next(err);
        res.redirect('/forgot');
    });
});

app.get('/reset/:token', (req, res) => {
    User.findOne({ resetPasswordToken: req.params.token, resetPasswordExpires: { $gt: Date.now() } }, (err, user) => {
        if (!user) {
            req.flash('error', '비밀번호 재설정 토큰이 유효하지 않거나 만료되었습니다.');
            return res.redirect('/forgot');
        }
        res.render('reset', { token: req.params.token });
    });
});

app.post('/reset/:token', (req, res) => {
    async.waterfall([
        (done) => {
            User.findOne({ resetPasswordToken: req.params.token, resetPasswordExpires: { $gt: Date.now() } }, (err, user) => {
                if (!user) {
                    req.flash('error', '비밀번호 재설정 토큰이 유효하지 않거나 만료되었습니다.');
                    return res.redirect('back');
                }
                if (req.body.password === req.body.confirm) {
                    user.setPassword(req.body.password, (err) => {
                        user.resetPasswordToken = undefined;
                        user.resetPasswordExpires = undefined;

                        user.save((err) => {
                            req.logIn(user, (err) => {
                                done(err, user);
                            });
                        });
                    })
                } else {
                    req.flash("error", "비밀번호가 일치하지 않습니다.");
                    return res.redirect('back');
                }
            });
        },
        (user, done) => {
            // 이메일 발송 로직 (옵션)
            req.flash('success', '비밀번호가 성공적으로 변경되었습니다.');
            res.redirect('/products');
        }
    ], (err) => {
        res.redirect('/');
    });
});

app.get('/login', (req, res) => {
    res.render('login');
});

app.post(
    '/login',
    passport.authenticate('local', { failureFlash: true, failureRedirect: '/login' }),
    (req, res) => {
        req.flash('success', '다시 오신 것을 환영합니다!');
        res.redirect('/products');
    }
);

app.get('/logout', (req, res, next) => {
    req.logout(function (err) {
        if (err) {
            return next(err);
        }
        req.flash('success', '성공적으로 로그아웃되었습니다.');
        res.redirect('/products');
    });
});

// --- Admin 라우트 ---
app.get('/admin/dashboard', isAdmin, async (req, res) => {
    const totalUsers = await User.countDocuments();
    const totalProducts = await Product.countDocuments();
    const totalPosts = await Post.countDocuments();
    res.render('admin/dashboard', { totalUsers, totalProducts, totalPosts });
});

app.get('/admin/users', isAdmin, async (req, res) => {
    const users = await User.find({});
    res.render('admin/users', { users });
});

app.delete('/admin/users/:id', isAdmin, async (req, res) => {
    try {
        await User.findByIdAndDelete(req.params.id);
        req.flash('success', '사용자를 성공적으로 삭제했습니다.');
    } catch (error) {
        req.flash('error', '사용자 삭제 중 오류가 발생했습니다.');
    }
    res.redirect('/admin/users');
});

app.get('/admin/products', isAdmin, async (req, res) => {
    const products = await Product.find({}).populate('author');
    res.render('admin/products', { products });
});

app.delete('/admin/products/:id', isAdmin, async (req, res) => {
    try {
        await Product.findByIdAndDelete(req.params.id);
        req.flash('success', '상품을 성공적으로 삭제했습니다.');
    } catch (error) {
        req.flash('error', '상품 삭제 중 오류가 발생했습니다.');
    }
    res.redirect('/admin/products');
});

app.get('/admin/posts', isAdmin, async (req, res) => {
    const posts = await Post.find({}).populate('author').sort({ createdAt: -1 });
    res.render('admin/posts', { posts });
});

// --- Socket.IO 설정 ---
io.on('connection', (socket) => {
    console.log('a user connected');

    socket.on('joinConversation', (conversationId) => {
        socket.join(conversationId);
        console.log(`User joined room: ${conversationId}`);
    });

    socket.on('joinUserRoom', (userId) => {
        socket.join(userId);
        console.log(`User with socket ID ${socket.id} joined room for user: ${userId}`);
    });

    socket.on('chatMessage', async (data) => {
        const { conversationId, senderId, receiverId, body } = data;

        // 1. 메시지를 DB에 저장
        const message = new Message({
            conversation: conversationId,
            sender: senderId,
            receiver: receiverId,
            body: body
        });
        await message.save();

        // 2. 대화의 마지막 메시지 정보 업데이트
        const conversation = await Conversation.findById(conversationId);
        conversation.lastMessage = message._id;
        await conversation.save();

        // 3. 보낸 사람 정보를 포함하여 메시지 브로드캐스트
        const populatedMessage = await Message.findById(message._id).populate('sender', 'username');
        io.to(conversationId).emit('newMessage', populatedMessage);
    });

    socket.on('disconnect', () => {
        console.log('user disconnected');
    });
});

server.listen(port, () => {
    console.log(`서버가 http://localhost:${port} 에서 실행 중입니다.`);
});
