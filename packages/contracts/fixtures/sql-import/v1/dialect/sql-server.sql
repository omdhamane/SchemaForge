USE [IMS]
GO
/****** Object:  Table [dbo].[Answer] ******/
SET ANSI_NULLS ON
GO
CREATE TABLE [dbo].[Answer](
	[AnswerId] [int] IDENTITY(1,1) NOT NULL,
	[Text] [nvarchar](200) NULL,
 CONSTRAINT [PK_Answer] PRIMARY KEY CLUSTERED ([AnswerId] ASC)
) ON [PRIMARY]
GO
CREATE TABLE [dbo].[Question](
	[QuestionId] [int] IDENTITY(1,1) NOT NULL,
	[AnswerId] [int] NULL
) ON [PRIMARY]
GO
