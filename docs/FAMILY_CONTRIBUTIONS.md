# Invite relatives and resume uploads · 邀请家人和断点续传

## On an iPhone

1. **Owner** — Open the intended library and choose **Invite someone to this library**.
   Enter the relative's phone number. Choose **Viewer** for browsing and uploading
   or **Contributor** so they can also create and edit their own stories.
   Select **Create invitation**, then **Share invitation** or **Copy registration link**.
   Send it privately. The code works once for 24 hours. Anyone with the link
   and the invited number can try to register, so treat the link like a password.
2. **Relative** — Open the link in Safari. For a new account, enter the invited
   number, your name and a password, then submit. The Web form defaults to +86.
   Include the country code for other numbers. Already have an account? Sign
   in and paste the owner's code under **Have an invitation to another library?**
3. Open **My uploads** and tap **Choose photos or videos**. Check the selection,
   then tap **Send for review**. Keep the page visible. The progress bar shows
   file checking first, then transfer. The owner reviews Web uploads before
   they appear in a shared gallery.
4. If you paused in the open tab, tap **Resume upload**. If you locked the phone,
   changed apps or closed Safari, reopen the same library with the same account
   in the same browser. Choose the **same file with the same name** and submit
   again. The browser checks the file and the server confirms where to continue.
   **Stop batch** cancels the current partial transfer and leaves completed items intact.

Choose up to 100 files at a time. Each JPEG or PNG can be up to **25 MiB**.
Each MP4 or MOV can be up to **16 GiB**. For HEIC, choose a JPEG copy.
For long videos, use reliable Wi-Fi and keep the same copy in Files. Exporting
a video again can change its bytes and start another transfer.

## 在 iPhone 上使用

1. **相册主人**在目标相册库里邀请家人。输入对方的手机号，选择**浏览者**或
   **协作者**。两者都能浏览和提交照片、视频。协作者还能创建和编辑自己的故事。
   轻点**生成邀请码**，再点**分享邀请**或**复制注册链接**。链接仅限私发，
   有效期为 24 小时，只能使用一次。请像保管密码一样保管链接。
2. **家人**用 Safari 打开链接，填写受邀手机号、姓名和密码后提交注册。
   手机号默认使用 +86，其他地区请填写国际区号。已有账号的家人请先登录，
   在**收到另一个相册库的邀请码？**中粘贴主人发来的邀请码，再点**接受邀请**。
3. 打开**我的上传**，轻点**选择照片或视频**，确认后点**提交审核**。
   上传时请让页面保持在前台。进度条先显示文件检查进度，再显示传输进度。
   主人审核后，家人才能在共享相册里看到这些内容。
4. 暂停后可在原页面点**继续上传**。如果锁屏、切换应用或关闭了页面，
   用原浏览器和原账号打开同一个相册库，重新选择**文件名和内容都相同**的文件，
   再次提交。系统核对后从服务器已收到的位置继续。**停止本批上传**会取消
   当前未传完的文件，已经收到的文件会保留。

每次最多选 100 个文件。JPEG、PNG 照片每张最多 **25 MiB**，MP4、MOV 视频
每个最多 **16 GiB**。HEIC 照片请选 JPEG 副本。长视频建议使用稳定的 Wi-Fi，
在“文件”中保留同一份视频，重新导出可能导致文件内容改变，需要从头上传。

## Operational details

- Deploy the API and Web assets together. The optional invitation role defaults
  to `viewer`. An owner can reissue or cancel unused codes by phone. Reissuing
  invalidates the previous code for that number and library. Invitations cannot
  change approved members, grant original downloads or grant owner controls.
- No migration is required. Legacy viewer digests remain valid. Contributor codes
  use a versioned key in the existing invitation table, so older servers cannot
  redeem them. On rollback, cancel unused links by phone. Accepted contributors
  retain their membership until an owner revokes it.
- The browser hashes large files in 1 MiB reads with the [bundled script](../THIRD_PARTY_NOTICES.md#locally-served-web-dependency).
  It sends at most 4 MiB per request to the existing authenticated upload API.
  PhotoHouse verifies the complete file before issuing a receipt.
- Resume uses up to 100 opaque local references scoped to the account, library,
  membership revision and file. They expire after seven days. They contain no
  filenames, phone numbers, media, passwords or session cookies. Clearing site
  storage or using a browser that blocks storage can prevent recovery after leaving.
  There is no background upload or automatic access to the phone's photo library.
