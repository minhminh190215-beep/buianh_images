# Flow Gen V16 - Setup Guide

## 🚀 Tính năng mới

- ✅ Tự động detect Proxy URL
- ✅ Hệ thống Key xác thực
- ✅ **Giới hạn số người dùng/key**
- ✅ Tự động kick session cũ khi vượt limit
- ✅ Session timeout sau 30 phút không hoạt động

---

## 📦 Deploy lên Vercel

### Bước 1: Upload code
1. Giải nén `flow-gen-v16.zip`
2. Upload lên GitHub hoặc kéo thả vào Vercel

### Bước 2: Tạo Vercel KV Database
1. Vào **Vercel Dashboard** → Chọn project
2. Vào tab **Storage**
3. Click **Create Database** → Chọn **KV**
4. Đặt tên (VD: `flowgen-sessions`)
5. Click **Create**
6. Vercel sẽ tự động thêm các biến môi trường cần thiết

### Bước 3: Cấu hình Keys
Vào **Settings** → **Environment Variables**, thêm:

```
VALID_KEYS = admin:5,team_design:3,nhanvien01:1,nhanvien02:1
```

**Format:** `key:maxUsers,key:maxUsers,...`

| Key | Max Users | Ý nghĩa |
|-----|-----------|---------|
| admin:5 | 5 | Key "admin" cho phép 5 người dùng đồng thời |
| team_design:3 | 3 | Key "team_design" cho phép 3 người |
| nhanvien01:1 | 1 | Key "nhanvien01" chỉ 1 người (mặc định) |

**Nếu không ghi số:** mặc định là 1 user/key
```
VALID_KEYS = admin,team1,nhanvien01
```

### Bước 4: Redeploy
Sau khi thêm biến môi trường → **Deployments** → **Redeploy**

---

## 🔧 Quản lý Keys

### Thêm key mới
```
VALID_KEYS = admin:5,team_design:3,new_key:2
```

### Thu hồi key
Xóa key khỏi danh sách → Redeploy

### Thay đổi giới hạn
```
# Trước
VALID_KEYS = team_design:3

# Sau (tăng lên 5)
VALID_KEYS = team_design:5
```

---

## 📐 Flow hoạt động

```
Người A login với key "team:2"
    → Session A tạo (1/2)

Người B login với key "team:2"  
    → Session B tạo (2/2)

Người C login với key "team:2"
    → Session A bị KICK
    → Session C tạo (2/2)
    → Người A phải login lại
```

---

## ⚠️ Lưu ý

1. **Vercel KV miễn phí 30MB** - đủ cho hàng ngàn sessions
2. **Session timeout 30 phút** - tự động xóa nếu không hoạt động
3. **Nếu không có Vercel KV** - tool vẫn chạy bằng memory (mất data khi restart)

---

## 🛠️ Troubleshooting

### "Session expired" liên tục
- Kiểm tra Vercel KV đã được kết nối chưa
- Kiểm tra tab Storage trong Vercel Dashboard

### Key không hoạt động
- Kiểm tra VALID_KEYS đã được set đúng chưa
- Đã Redeploy sau khi thêm biến môi trường chưa

### Bị kick liên tục
- Key đã đạt giới hạn số người
- Tăng maxUsers trong VALID_KEYS
