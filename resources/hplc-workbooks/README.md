# 本地统计工作簿

如需自动显示本地统计表，可将自己的 `HPLC_2024与2025_样品统计.xlsx` 放在此目录。浏览器预览和从源码运行的桌面应用会在这里读取工作簿。其他文件可从 **Excel 工作簿 → 打开 Excel 文件** 选择。

此目录的数据文件由 Git 忽略。`npm run dist:win` 可生成包含该工作簿的本机包。`npm run dist:win:public` 生成面向 GitHub Release 的包，排除整个本地工作簿目录。
