const express = require('express');
const router = express.Router();
const Post = require('../models/post');
const Comment = require('../models/comment');

// Middleware
const isLoggedIn = (req, res, next) => {
    if (!req.isAuthenticated()) {
        req.flash('error', '먼저 로그인해야 합니다.');
        return res.redirect('/login');
    }
    next();
};

const isAdmin = (req, res, next) => {
    if (!req.isAuthenticated() || !req.user.isAdmin) {
        req.flash('error', '관리자 권한이 없습니다.');
        return res.redirect('/');
    }
    next();
};

const isPostAuthor = async (req, res, next) => {
    const { id } = req.params;
    const post = await Post.findById(id);
    if (!post.author.equals(req.user._id)) {
        req.flash('error', '글을 수정하거나 삭제할 권한이 없습니다.');
        return res.redirect(`/posts/${id}`);
    }
    next();
};

// --- Routes ---

// General Board & Announcements List
router.get('/', async (req, res) => {
    const { boardType } = req.query;
    if (!boardType || !['announcement', 'general'].includes(boardType)) {
        return res.redirect('/'); // Or show a generic error/community page
    }

    const posts = await Post.find({ boardType }).sort({ createdAt: -1 }).populate('author');
    res.render('posts/index', { posts, boardType });
});

// New Post Form
router.get('/new', isLoggedIn, (req, res) => {
    const { boardType } = req.query;
    if (!boardType || (boardType === 'announcement' && !req.user.isAdmin)) {
        req.flash('error', '글을 작성할 권한이 없습니다.');
        return res.redirect('/');
    }
    res.render('posts/new', { boardType });
});

// Create New Post
router.post('/', isLoggedIn, async (req, res) => {
    const { title, content, boardType } = req.body;

    if (boardType === 'announcement' && !req.user.isAdmin) {
        req.flash('error', '공지사항을 작성할 권한이 없습니다.');
        return res.redirect('/');
    }

    const newPost = new Post({
        title,
        content,
        boardType,
        author: req.user._id
    });
    await newPost.save();
    req.flash('success', '게시물이 성공적으로 등록되었습니다.');
    res.redirect(`/posts/${newPost._id}`);
});

// Show Post
router.get('/:id', async (req, res) => {
    const post = await Post.findById(req.params.id).populate('author').populate({
        path: 'comments',
        populate: { path: 'author' }
    });
    if (!post) {
        req.flash('error', '게시물을 찾을 수 없습니다.');
        return res.redirect('/');
    }
    res.render('posts/show', { post });
});

// Edit Post Form
router.get('/:id/edit', isLoggedIn, isPostAuthor, async (req, res) => {
    const post = await Post.findById(req.params.id);
    res.render('posts/edit', { post });
});

// Update Post
router.put('/:id', isLoggedIn, isPostAuthor, async (req, res) => {
    const { id } = req.params;
    const { title, content } = req.body;
    await Post.findByIdAndUpdate(id, { title, content });
    req.flash('success', '게시물이 성공적으로 수정되었습니다.');
    res.redirect(`/posts/${id}`);
});

// Delete Post
router.delete('/:id', isLoggedIn, async (req, res) => {
    const { id } = req.params;
    const post = await Post.findById(id);

    // Allow author or admin to delete
    if (!post.author.equals(req.user._id) && !req.user.isAdmin) {
        req.flash('error', '게시물을 삭제할 권한이 없습니다.');
        return res.redirect('back');
    }

    await Post.findByIdAndDelete(id);
    req.flash('success', '게시물이 성공적으로 삭제되었습니다.');
    // Redirect to the correct board index
    res.redirect(`/posts?boardType=${post.boardType}`);
});

// --- Comment Routes for Posts ---
router.post('/:id/comments', isLoggedIn, async (req, res) => {
    const post = await Post.findById(req.params.id);
    const comment = new Comment(req.body.comment);
    comment.author = req.user._id;
    post.comments.push(comment);
    await comment.save();
    await post.save();
    req.flash('success', '댓글이 성공적으로 등록되었습니다.');
    res.redirect(`/posts/${post._id}`);
});

router.delete('/:id/comments/:commentId', isLoggedIn, async (req, res) => {
    const { id, commentId } = req.params;
    const comment = await Comment.findById(commentId);

    // Allow comment author or admin to delete
    if (!comment.author.equals(req.user._id) && !req.user.isAdmin) {
        req.flash('error', '댓글을 삭제할 권한이 없습니다.');
        return res.redirect('back');
    }

    await Post.findByIdAndUpdate(id, { $pull: { comments: commentId } });
    await Comment.findByIdAndDelete(commentId);
    req.flash('success', '댓글이 성공적으로 삭제되었습니다.');
    res.redirect(`/posts/${id}`);
});

module.exports = router;
