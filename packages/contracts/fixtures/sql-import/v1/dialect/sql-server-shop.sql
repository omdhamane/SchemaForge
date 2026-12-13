USE [Shop]
GO
/****** Object:  Table [dbo].[Customer]    Script Date: 13/12/2026 10:00:00 ******/
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO
CREATE TABLE [dbo].[Customer](
	[CustomerId] [int] IDENTITY(1,1) NOT NULL,
	[Email] [nvarchar](256) NOT NULL,
	[FullName] [nvarchar](100) NOT NULL,
	[Notes] [nvarchar](max) NULL,
	[CountryCode] [nchar](2) NOT NULL,
	[IsActive] [bit] NOT NULL,
	[ExternalKey] [uniqueidentifier] NOT NULL,
	[CreatedAt] [datetime2](7) NOT NULL,
 CONSTRAINT [PK_Customer] PRIMARY KEY CLUSTERED
(
	[CustomerId] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON, OPTIMIZE_FOR_SEQUENTIAL_KEY = OFF) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO
/****** Object:  Table [dbo].[Product]    Script Date: 13/12/2026 10:00:00 ******/
CREATE TABLE [dbo].[Product](
	[ProductId] [int] IDENTITY(1,1) NOT NULL,
	[Sku] [varchar](32) NOT NULL,
	[Name] [nvarchar](200) NOT NULL,
	[Description] [ntext] NULL,
	[Price] [money] NOT NULL,
	[Weight] [decimal](9, 3) NULL,
	[Stock] [smallint] NOT NULL,
	[Rating] [tinyint] NULL,
	[Image] [varbinary](max) NULL,
	[Spec] [xml] NULL,
 CONSTRAINT [PK_Product] PRIMARY KEY CLUSTERED
(
	[ProductId] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY],
 CONSTRAINT [UQ_Product_Sku] UNIQUE NONCLUSTERED
(
	[Sku] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO
/****** Object:  Table [dbo].[Order]    Script Date: 13/12/2026 10:00:00 ******/
CREATE TABLE [dbo].[Order](
	[OrderId] [bigint] IDENTITY(1000,1) NOT NULL,
	[CustomerId] [int] NOT NULL,
	[OrderDate] [datetime] NOT NULL,
	[ShippedAt] [datetimeoffset](7) NULL,
	[Status] [nvarchar](20) NOT NULL,
	[Total] [decimal](18, 2) NOT NULL,
 CONSTRAINT [PK_Order] PRIMARY KEY CLUSTERED
(
	[OrderId] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY]
) ON [PRIMARY]
GO
/****** Object:  Table [dbo].[Order Line]    Script Date: 13/12/2026 10:00:00 ******/
CREATE TABLE [dbo].[Order Line](
	[OrderId] [bigint] NOT NULL,
	[LineNo] [smallint] NOT NULL,
	[ProductId] [int] NOT NULL,
	[Quantity] [int] NOT NULL,
	[UnitPrice] [money] NOT NULL,
	[LineTotal]  AS ([Quantity]*[UnitPrice]),
 CONSTRAINT [PK_Order_Line] PRIMARY KEY CLUSTERED
(
	[OrderId] ASC,
	[LineNo] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY]
) ON [PRIMARY]
GO
/****** Object:  Table [dbo].[Review]    Script Date: 13/12/2026 10:00:00 ******/
CREATE TABLE [dbo].[Review](
	[ReviewId] [int] IDENTITY(1,1) NOT NULL PRIMARY KEY,
	[ProductId] [int] NOT NULL REFERENCES [dbo].[Product] ([ProductId]) ON DELETE CASCADE,
	[CustomerId] [int] NULL,
	[Stars] [tinyint] NOT NULL CHECK ([Stars] BETWEEN 1 AND 5),
	[Body] [nvarchar](max) NULL,
	[PostedAt] [smalldatetime] NOT NULL DEFAULT (getdate()),
	[Status] [varchar](10) NOT NULL CONSTRAINT [DF_Review_Status] DEFAULT ('new'),
	[ExpiresAt] [datetime2](7) NULL DEFAULT (dateadd(day,(30),getdate()))
)
GO
/****** Object:  Index [IX_Customer_Email]    Script Date: 13/12/2026 10:00:00 ******/
CREATE UNIQUE NONCLUSTERED INDEX [IX_Customer_Email] ON [dbo].[Customer]
(
	[Email] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, SORT_IN_TEMPDB = OFF, IGNORE_DUP_KEY = OFF, DROP_EXISTING = OFF, ONLINE = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY]
GO
/****** Object:  Index [IX_Order_CustomerId_OrderDate]    Script Date: 13/12/2026 10:00:00 ******/
CREATE NONCLUSTERED INDEX [IX_Order_CustomerId_OrderDate] ON [dbo].[Order]
(
	[CustomerId] ASC,
	[OrderDate] DESC
)
INCLUDE([Total]) WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, SORT_IN_TEMPDB = OFF, DROP_EXISTING = OFF, ONLINE = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY]
GO
CREATE NONCLUSTERED INDEX [IX_Order_Open] ON [dbo].[Order] ([Status]) WHERE ([ShippedAt] IS NULL)
GO
ALTER TABLE [dbo].[Customer] ADD  CONSTRAINT [DF_Customer_IsActive]  DEFAULT ((1)) FOR [IsActive]
GO
ALTER TABLE [dbo].[Customer] ADD  CONSTRAINT [DF_Customer_ExternalKey]  DEFAULT (newid()) FOR [ExternalKey]
GO
ALTER TABLE [dbo].[Customer] ADD  CONSTRAINT [DF_Customer_CreatedAt]  DEFAULT (sysdatetime()) FOR [CreatedAt]
GO
ALTER TABLE [dbo].[Product] ADD  CONSTRAINT [DF_Product_Price]  DEFAULT ((0)) FOR [Price]
GO
ALTER TABLE [dbo].[Product] ADD  CONSTRAINT [DF_Product_Stock]  DEFAULT ((0)) FOR [Stock]
GO
ALTER TABLE [dbo].[Order] ADD  CONSTRAINT [DF_Order_OrderDate]  DEFAULT (getdate()) FOR [OrderDate]
GO
ALTER TABLE [dbo].[Order] ADD  CONSTRAINT [DF_Order_Status]  DEFAULT (N'pending') FOR [Status]
GO
ALTER TABLE [dbo].[Order]  WITH CHECK ADD  CONSTRAINT [FK_Order_Customer] FOREIGN KEY([CustomerId])
REFERENCES [dbo].[Customer] ([CustomerId])
GO
ALTER TABLE [dbo].[Order] CHECK CONSTRAINT [FK_Order_Customer]
GO
ALTER TABLE [dbo].[Order Line]  WITH CHECK ADD  CONSTRAINT [FK_Order_Line_Order] FOREIGN KEY([OrderId])
REFERENCES [dbo].[Order] ([OrderId])
ON DELETE CASCADE
GO
ALTER TABLE [dbo].[Order Line] CHECK CONSTRAINT [FK_Order_Line_Order]
GO
ALTER TABLE [dbo].[Order Line]  WITH NOCHECK ADD  CONSTRAINT [FK_Order_Line_Product] FOREIGN KEY([ProductId])
REFERENCES [dbo].[Product] ([ProductId])
GO
ALTER TABLE [dbo].[Review]  WITH CHECK ADD  CONSTRAINT [FK_Review_Customer] FOREIGN KEY([CustomerId])
REFERENCES [dbo].[Customer] ([CustomerId])
ON DELETE SET NULL
GO
ALTER TABLE [dbo].[Product]  WITH CHECK ADD  CONSTRAINT [CK_Product_Price] CHECK  (([Price]>=(0)))
GO
/****** Object:  View [dbo].[OpenOrders]    Script Date: 13/12/2026 10:00:00 ******/
CREATE VIEW [dbo].[OpenOrders]
AS
SELECT o.[OrderId], o.[CustomerId], o.[Total] FROM [dbo].[Order] AS o WHERE o.[ShippedAt] IS NULL;
GO
/****** Object:  StoredProcedure [dbo].[GetCustomerOrders]    Script Date: 13/12/2026 10:00:00 ******/
CREATE PROCEDURE [dbo].[GetCustomerOrders]
	@CustomerId int
AS
BEGIN
	SET NOCOUNT ON;
	SELECT [OrderId], [OrderDate], [Total] FROM [dbo].[Order] WHERE [CustomerId] = @CustomerId;
END
GO
/****** Object:  Trigger [dbo].[trg_Order_Status]    Script Date: 13/12/2026 10:00:00 ******/
CREATE TRIGGER [dbo].[trg_Order_Status] ON [dbo].[Order] AFTER UPDATE
AS
BEGIN
	SET NOCOUNT ON;
	UPDATE [dbo].[Order] SET [Status] = N'changed' WHERE [OrderId] IN (SELECT [OrderId] FROM inserted);
END
GO
ALTER TABLE [dbo].[Order] ENABLE TRIGGER [trg_Order_Status]
GO
GRANT SELECT ON [dbo].[OpenOrders] TO [reporting]
GO
