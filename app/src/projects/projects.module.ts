import { Module } from '@nestjs/common';
import { ProfileController } from '../users/profile.controller';
import { ProfileService } from '../users/profile.service';
import { ProjectAccess } from './access.service';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { LessonsController } from './lessons.controller';
import { LessonsService } from './lessons.service';
import { RoleRequestsController } from './role-requests.controller';
import { RoleRequestsService } from './role-requests.service';
import { DuplicateController } from './duplicate.controller';
import { DuplicateService } from './duplicate.service';
import { HoldsService } from './holds.service';
import { DepartmentTransferService } from './department-transfer.service';
import { GrantsController } from './grants.controller';
import { GrantsService } from './grants.service';
import { MembersController } from './members.controller';
import { MembershipsService } from './memberships.service';
import { OrganisationController } from './organisation.controller';
import { OrganisationService } from './organisation.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { ParentViewsController } from './parent-views.controller';
import { ParentViewsService } from './parent-views.service';
import { SubProjectsController } from './sub-projects.controller';
import { SubProjectsService } from './sub-projects.service';
import { StageTemplatesController } from './stage-templates.controller';
import { StageTemplatesService } from './stage-templates.service';

@Module({
  controllers: [OrganisationController, ProjectsController, DuplicateController, SubProjectsController, ParentViewsController, MembersController, InvitationsController, GrantsController, StageTemplatesController, ProfileController, LessonsController, RoleRequestsController],
  providers: [ProjectAccess, OrganisationService, ProjectsService, DuplicateService, SubProjectsService, ParentViewsService, MembershipsService, InvitationsService, HoldsService, GrantsService, DepartmentTransferService, StageTemplatesService, ProfileService, LessonsService, RoleRequestsService],
  exports: [ProjectAccess, OrganisationService, InvitationsService, StageTemplatesService],
})
export class ProjectsModule {}
